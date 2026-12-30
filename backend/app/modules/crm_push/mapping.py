"""CRM 线索推送的业务筛选与字段映射。

这里只处理 AgentHub 线索到 CRM 表单的纯数据变换，不做数据库和 HTTP 操作，
便于对状态、类型和手机号规则做独立测试。
"""

from dataclasses import dataclass
from datetime import datetime
import re
from typing import Any


CRM_TYPE_MAP: dict[str, str] = {
    "仓储": "仓储",
    "加工": "加工",
    "保理": "保理",
    "国内运输": "运输",
    "海外货运": "货代",
    "贸易": "供应链",
    "再生": "再生资源",
    "再生（废钢）": "再生资源",
}

# 名称按 CRM 接口文档原样保留；其中 forwarderDescriptionn 末尾确实是两个 n，
# 不要为了看起来整齐而修正，否则 CRM 收不到货代需求描述。
CRM_DESCRIPTION_FIELD_BY_TYPE: dict[str, str] = {
    "仓储": "storageAddress",
    "加工": "processDescription",
    "运输": "transportDescription",
    "供应链": "supplyDescription",
    "保理": "FactoringDescription",
    "货代": "forwarderDescriptionn",
    "再生资源": "resourcesDescription",
}

CRM_FIXED_FIELDS: dict[str, str] = {
    "SourceOfClues": "产业互联及精准营销平台",
    "ClueStatus": "待分配",
    "ClueTrueOrNot": "有效",
}

CN_MOBILE_PATTERN = re.compile(r"^1[3-9]\d{9}$")

SKIP_STATUS_NOT_ALLOWED = "status_not_allowed"
SKIP_MISSING_SUMMARY = "missing_requirement_summary"
SKIP_MISSING_TYPES = "missing_requirement_types"
SKIP_UNSUPPORTED_TYPE = "unsupported_requirement_type"
SKIP_MISSING_TRACE = "missing_invocation_trace"
SKIP_MISSING_USER_NAME = "missing_user_name"
SKIP_MISSING_PHONE = "missing_phone"
SKIP_INVALID_PHONE = "invalid_mobile_phone"


@dataclass(frozen=True)
class LeadSnapshot:
    """线索及最近一次成功捕获留痕所需的最小字段集合。"""

    lead_id: str
    status: str
    requirement_summary: str | None
    requirement_types: Any
    updated_at: datetime
    invocation_record_id: str | None
    user_name: str | None
    phone_normalized: str | None


@dataclass(frozen=True)
class LeadEvaluation:
    snapshot: LeadSnapshot
    eligible: bool
    reason: str | None = None
    crm_type: str | None = None
    full_name: str | None = None
    crm_phone: str | None = None
    requirement_summary: str | None = None


def _non_empty(value: Any) -> bool:
    return value is not None and str(value).strip() != ""


def to_crm_mobile(phone: str | None) -> str | None:
    """把留痕手机号转换为 CRM 接受的 11 位大陆手机号。

    只接受 `+86` 前缀或已经是 11 位手机号的值；座机、其他区号和其他格式
    一律返回 None，不能通过简单截断字符串猜测归属地。
    """
    if not phone:
        return None
    value = phone.strip()
    if value.startswith("+86"):
        value = value[3:]
    if CN_MOBILE_PATTERN.fullmatch(value):
        return value
    return None


def _first_requirement_type(requirement_types: Any) -> str | None:
    if not isinstance(requirement_types, list) or not requirement_types:
        return None
    first = requirement_types[0]
    if not isinstance(first, str) or not first.strip():
        return None
    return first.strip()


def evaluate_lead(
    snapshot: LeadSnapshot,
    allowed_statuses: set[str],
) -> LeadEvaluation:
    """判断线索是否满足第一版推送条件，并返回唯一跳过原因。"""
    if snapshot.status not in allowed_statuses:
        return LeadEvaluation(
            snapshot=snapshot,
            eligible=False,
            reason=SKIP_STATUS_NOT_ALLOWED,
        )

    summary = snapshot.requirement_summary.strip() if snapshot.requirement_summary else ""
    if not summary:
        return LeadEvaluation(
            snapshot=snapshot,
            eligible=False,
            reason=SKIP_MISSING_SUMMARY,
        )

    first_type = _first_requirement_type(snapshot.requirement_types)
    if first_type is None:
        return LeadEvaluation(
            snapshot=snapshot,
            eligible=False,
            reason=SKIP_MISSING_TYPES,
        )

    crm_type = CRM_TYPE_MAP.get(first_type)
    if crm_type is None:
        return LeadEvaluation(
            snapshot=snapshot,
            eligible=False,
            reason=SKIP_UNSUPPORTED_TYPE,
        )

    if not _non_empty(snapshot.invocation_record_id):
        return LeadEvaluation(
            snapshot=snapshot,
            eligible=False,
            reason=SKIP_MISSING_TRACE,
        )

    full_name = snapshot.user_name.strip() if snapshot.user_name else ""
    if not full_name:
        return LeadEvaluation(
            snapshot=snapshot,
            eligible=False,
            reason=SKIP_MISSING_USER_NAME,
        )

    if not _non_empty(snapshot.phone_normalized):
        return LeadEvaluation(
            snapshot=snapshot,
            eligible=False,
            reason=SKIP_MISSING_PHONE,
        )

    crm_phone = to_crm_mobile(snapshot.phone_normalized)
    if crm_phone is None:
        return LeadEvaluation(
            snapshot=snapshot,
            eligible=False,
            reason=SKIP_INVALID_PHONE,
        )

    return LeadEvaluation(
        snapshot=snapshot,
        eligible=True,
        crm_type=crm_type,
        full_name=full_name,
        crm_phone=crm_phone,
        requirement_summary=summary,
    )


def build_crm_data(evaluation: LeadEvaluation) -> dict[str, str]:
    """根据已通过筛选的评估结果生成 CRM `data` 对象。"""
    if not evaluation.eligible:
        raise ValueError("cannot build CRM data for an ineligible lead")
    if (
        evaluation.crm_type is None
        or evaluation.full_name is None
        or evaluation.crm_phone is None
        or evaluation.requirement_summary is None
    ):
        raise ValueError("incomplete CRM evaluation")

    description_field = CRM_DESCRIPTION_FIELD_BY_TYPE.get(evaluation.crm_type)
    if description_field is None:
        raise ValueError(f"missing CRM description field for type {evaluation.crm_type}")

    data: dict[str, str] = {
        "fullName": evaluation.full_name,
        "contactInformation": evaluation.crm_phone,
        "RequirementType": evaluation.crm_type,
        description_field: evaluation.requirement_summary,
    }
    data.update(CRM_FIXED_FIELDS)
    return data
