"""CRM 线索库 OpenAPI 客户端。

只封装 OAuth 取 Token 和发起流程两个协议动作。业务字段映射、发送台账和重试
策略不在这里处理。访问 Token 只保存在当前进程内存中，不写入日志或数据库。
"""

from dataclasses import dataclass
import re
import time
from typing import Any, Protocol

import httpx

from app.core.config import Settings


WORKFLOW_CODE = "ClueCirculation"
TOKEN_PATH = "/api/oauth/token"
START_WORKFLOW_PATH = "/api/openapi/v3/workflow/start"
TOKEN_REFRESH_MARGIN_SECONDS = 300

_PHONE_IN_TEXT_PATTERN = re.compile(r"(?<!\d)(?:\+?86)?1[3-9]\d{9}(?!\d)")


class CrmClientError(Exception):
    """CRM 调用错误基类。

    code 是平台内部稳定的错误码；message 面向运维，会去掉控制字符和手机号。
    """

    def __init__(
        self,
        code: str,
        message: str,
        *,
        http_status: int | None = None,
    ):
        super().__init__(message)
        self.code = code
        self.message = sanitize_error_message(message)
        self.http_status = http_status


class CrmTemporaryError(CrmClientError):
    """已确认未创建流程，可安全重试的失败。"""


class CrmTokenError(CrmTemporaryError):
    """取不到或刷新不了 Token；整轮应停止，而不是继续逐条消耗任务。"""


class CrmRejectedError(CrmClientError):
    """CRM 明确拒绝，不自动重试。"""


class CrmUncertainError(CrmClientError):
    """发送后结果不确定，禁止自动重试，必须与 CRM 人工核对。"""


@dataclass(frozen=True)
class CrmStartResult:
    workflow_instance_id: str
    work_item_id: str


class CrmClientProtocol(Protocol):
    def get_access_token(self) -> str: ...

    def start_workflow(self, request_payload: dict[str, Any]) -> CrmStartResult: ...

    def close(self) -> None: ...


def sanitize_error_message(message: str, *, max_length: int = 300) -> str:
    """清理错误文本，避免换行注入和手机号进入日志或数据库。"""
    cleaned = " ".join(str(message).split())
    cleaned = _PHONE_IN_TEXT_PATTERN.sub("***", cleaned)
    return cleaned[:max_length]


def build_workflow_request(
    data: dict[str, Any],
    *,
    user_id: str,
    department_id: str,
) -> dict[str, Any]:
    return {
        "userId": user_id,
        "departmentId": department_id,
        "workflowCode": WORKFLOW_CODE,
        "finishStart": True,
        "data": data,
    }


class CrmClient:
    def __init__(
        self,
        *,
        base_url: str,
        client_id: str,
        client_secret: str,
        timeout_seconds: float = 20.0,
        transport: httpx.BaseTransport | None = None,
    ):
        self._base_url = base_url.rstrip("/")
        self._client_id = client_id
        self._client_secret = client_secret
        self._timeout_seconds = timeout_seconds
        self._access_token: str | None = None
        self._token_expires_at: float = 0.0
        self._http = httpx.Client(
            timeout=httpx.Timeout(timeout_seconds, connect=min(5.0, timeout_seconds)),
            follow_redirects=False,
            transport=transport,
        )

    @classmethod
    def from_settings(cls, settings: Settings) -> "CrmClient":
        if not settings.crm_base_url:
            raise ValueError("CRM base URL is not configured")
        client_secret = (
            settings.crm_client_secret.get_secret_value()
            if settings.crm_client_secret is not None
            else ""
        )
        if not settings.crm_client_id or not client_secret:
            raise ValueError("CRM client credentials are not configured")
        return cls(
            base_url=settings.crm_base_url,
            client_id=settings.crm_client_id,
            client_secret=client_secret,
            timeout_seconds=settings.crm_request_timeout_seconds,
        )

    def close(self) -> None:
        self._http.close()

    def get_access_token(self, *, force_refresh: bool = False) -> str:
        return self._get_access_token(force_refresh=force_refresh, deadline=None)

    def _get_access_token(
        self,
        *,
        force_refresh: bool,
        deadline: float | None,
    ) -> str:
        now = time.monotonic()
        if (
            not force_refresh
            and self._access_token
            and now < self._token_expires_at
        ):
            return self._access_token
        self._access_token = None
        timeout_seconds = None
        if deadline is not None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise CrmTokenError(
                    "CRM_TOKEN_BUDGET_EXHAUSTED",
                    "CRM request budget was exhausted before token acquisition",
                )
            timeout_seconds = remaining
        token, expires_in = self._request_token(timeout_seconds=timeout_seconds)
        self._access_token = token
        self._token_expires_at = now + max(0, expires_in - TOKEN_REFRESH_MARGIN_SECONDS)
        return token

    def _request_token(self, *, timeout_seconds: float | None = None) -> tuple[str, int]:
        request_kwargs: dict[str, Any] = {}
        if timeout_seconds is not None:
            request_kwargs["timeout"] = httpx.Timeout(
                timeout_seconds,
                connect=min(5.0, timeout_seconds),
            )
        try:
            response = self._http.post(
                f"{self._base_url}{TOKEN_PATH}",
                data={
                    "grant_type": "client_credentials",
                    "client_id": self._client_id,
                    "client_secret": self._client_secret,
                },
                headers={"Accept": "application/json"},
                **request_kwargs,
            )
        except httpx.TimeoutException as exc:
            raise CrmTokenError("CRM_TOKEN_TIMEOUT", "CRM token request timed out") from exc
        except httpx.HTTPError as exc:
            raise CrmTokenError("CRM_TOKEN_REQUEST_FAILED", "CRM token request failed") from exc

        if response.status_code != 200:
            if response.status_code in (400, 401, 403):
                raise CrmTokenError(
                    "CRM_TOKEN_REJECTED",
                    f"CRM rejected token request with HTTP {response.status_code}",
                    http_status=response.status_code,
                )
            raise CrmTokenError(
                "CRM_TOKEN_HTTP_ERROR",
                f"CRM token request returned HTTP {response.status_code}",
                http_status=response.status_code,
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise CrmTokenError(
                "CRM_TOKEN_INVALID_RESPONSE",
                "CRM token response is not valid JSON",
                http_status=response.status_code,
            ) from exc
        if not isinstance(payload, dict):
            raise CrmTokenError(
                "CRM_TOKEN_INVALID_RESPONSE",
                "CRM token response has unexpected structure",
                http_status=response.status_code,
            )
        access_token = payload.get("access_token")
        if not isinstance(access_token, str) or not access_token:
            raise CrmTokenError(
                "CRM_TOKEN_MISSING",
                "CRM token response did not include access_token",
                http_status=response.status_code,
            )
        expires_value = payload.get("expires_in")
        try:
            expires_in = int(expires_value)
        except (TypeError, ValueError):
            expires_in = 3600
        return access_token, expires_in

    def start_workflow(self, request_payload: dict[str, Any]) -> CrmStartResult:
        # 整条发送任务（可能包含 401 后的 Token 刷新与重试）共用一个总预算，
        # 避免租约在客户端仍等待响应时被误判过期。
        deadline = time.monotonic() + self._timeout_seconds
        token = self._get_access_token(force_refresh=False, deadline=deadline)
        for auth_attempt in range(2):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise CrmTemporaryError(
                    "CRM_REQUEST_BUDGET_EXHAUSTED",
                    "CRM request budget was exhausted before sending",
                )
            try:
                response = self._http.post(
                    f"{self._base_url}{START_WORKFLOW_PATH}",
                    json=request_payload,
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Accept": "application/json",
                    },
                    timeout=httpx.Timeout(
                        remaining,
                        connect=min(5.0, remaining),
                    ),
                )
            except (
                httpx.ConnectError,
                httpx.ConnectTimeout,
                httpx.ProxyError,
                httpx.UnsupportedProtocol,
            ) as exc:
                # 连接尚未建立，CRM 不会收到完整业务请求，可以安全重试。
                raise CrmTemporaryError(
                    "CRM_CONNECT_FAILED",
                    "could not connect to CRM",
                ) from exc
            except httpx.TransportError as exc:
                # 请求可能已发出或响应在途丢失；无法确认是否创建流程时必须停发。
                raise CrmUncertainError(
                    "CRM_TRANSPORT_UNCERTAIN",
                    "CRM request outcome is uncertain",
                ) from exc

            if response.status_code in (401, 403) and auth_attempt == 0:
                # 鉴权在业务处理前失败，刷新 Token 后最多安全重发一次。
                token = self._get_access_token(force_refresh=True, deadline=deadline)
                continue
            if response.status_code in (401, 403):
                raise CrmRejectedError(
                    "CRM_AUTH_REJECTED",
                    f"CRM rejected authentication with HTTP {response.status_code}",
                    http_status=response.status_code,
                )
            if response.status_code == 429:
                raise CrmTemporaryError(
                    "CRM_RATE_LIMITED",
                    "CRM rate limited the request",
                    http_status=response.status_code,
                )
            if response.status_code == 408:
                raise CrmUncertainError(
                    "CRM_REQUEST_TIMEOUT",
                    "CRM request timed out with HTTP 408",
                    http_status=response.status_code,
                )
            if 400 <= response.status_code < 500:
                raise CrmRejectedError(
                    "CRM_HTTP_REJECTED",
                    f"CRM rejected request with HTTP {response.status_code}",
                    http_status=response.status_code,
                )
            if response.status_code >= 500:
                raise CrmUncertainError(
                    "CRM_SERVER_ERROR",
                    f"CRM returned HTTP {response.status_code}",
                    http_status=response.status_code,
                )
            if response.status_code != 200:
                raise CrmUncertainError(
                    "CRM_UNEXPECTED_HTTP_STATUS",
                    f"CRM returned unexpected HTTP {response.status_code}",
                    http_status=response.status_code,
                )

            try:
                payload = response.json()
            except ValueError as exc:
                raise CrmUncertainError(
                    "CRM_INVALID_RESPONSE",
                    "CRM response is not valid JSON",
                    http_status=response.status_code,
                ) from exc
            if not isinstance(payload, dict):
                raise CrmUncertainError(
                    "CRM_INVALID_RESPONSE",
                    "CRM response has unexpected structure",
                    http_status=response.status_code,
                )

            errcode = payload.get("errcode")
            if errcode is None:
                raise CrmUncertainError(
                    "CRM_MISSING_ERRCODE",
                    "CRM response did not include errcode",
                    http_status=response.status_code,
                )
            if str(errcode) != "0":
                errmsg = payload.get("errmsg") or "CRM business rejection"
                raise CrmRejectedError(
                    "CRM_BUSINESS_REJECTED",
                    str(errmsg),
                    http_status=response.status_code,
                )

            result_data = payload.get("data")
            workflow_instance_id = None
            work_item_id = None
            if isinstance(result_data, dict):
                workflow_instance_id = result_data.get("workflowInstanceId")
                work_item_id = result_data.get("workItemId")
            if (
                isinstance(workflow_instance_id, str)
                and workflow_instance_id.strip()
                and isinstance(work_item_id, str)
                and work_item_id.strip()
            ):
                return CrmStartResult(
                    workflow_instance_id=workflow_instance_id.strip(),
                    work_item_id=work_item_id.strip(),
                )
            raise CrmUncertainError(
                "CRM_MISSING_FLOW_IDS",
                "CRM reported success without workflow instance or work item IDs",
                http_status=response.status_code,
            )

        # 循环内两次鉴权分支均已返回或抛错，仅作为类型收口。
        raise CrmRejectedError("CRM_AUTH_REJECTED", "CRM authentication failed")
