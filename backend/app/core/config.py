from functools import lru_cache

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.core.enums import LeadStatus


DEV_EMBED_EXTERNAL_TOKEN_SECRET = "dev-industrial-embed-token-secret-change-me"
DEV_API_KEY_SIGNING_SECRET = "dev-only-change-me-please"
DEV_AUTH_TOKEN_SECRET = "dev-auth-secret-change-me-please"
PRODUCTION_ENVIRONMENTS = frozenset({"prod", "production"})
PRODUCTION_EMBED_SECRET_MIN_LENGTH = 32
INSECURE_EMBED_SECRET_VALUES = frozenset(
    {
        DEV_EMBED_EXTERNAL_TOKEN_SECRET,
        DEV_API_KEY_SIGNING_SECRET,
        DEV_AUTH_TOKEN_SECRET,
        "change-me-to-industrial-embed-token-secret",
    }
)
INSECURE_EMBED_SECRET_MARKERS = ("change-me", "changeme", "dev-", "dev_", "example", "placeholder")
DEFAULT_AUTH_COOKIE_NAME = "agenthub_session"
DEFAULT_EMBED_SESSION_COOKIE_NAME = "agenthub_embed_session"
CRM_TEST_BASE_URL = "https://crmtest.zjmi56.com"
CRM_PRODUCTION_BASE_URL = "https://crm.zjmi56.com"
CRM_PRODUCTION_INTERNAL_BASE_URL = "http://10.128.140.201:8080"


class Settings(BaseSettings):
    app_name: str = "AgentHub"
    app_version: str = "0.1.0"
    environment: str = "local"
    debug: bool = False
    api_v1_prefix: str = "/api/v1"
    server_host: str = "0.0.0.0"
    server_port: int = 8240
    database_url: str = "mysql+pymysql://agenthub:agenthub@localhost:3306/agenthub?charset=utf8mb4"
    # 单元测试使用的独立数据库；必须与开发/生产库分开，测试会反复建表删表。
    # 必须在 .env 显式配置 TEST_DATABASE_URL；未配置时运行测试会直接报错，避免误连业务库。
    test_database_url: str | None = None
    api_key_signing_secret: str = Field(default="dev-only-change-me-please", min_length=16)
    # 登录态配置
    auth_token_secret: str = Field(default="dev-auth-secret-change-me-please", min_length=32)
    auth_token_issuer: str = "agenthub"
    auth_cookie_name: str = DEFAULT_AUTH_COOKIE_NAME
    auth_cookie_secure: bool = False
    auth_cookie_samesite: str = "lax"
    auth_cookie_domain: str | None = None
    access_token_expire_minutes: int = 20
    session_idle_expire_minutes: int = 60
    session_id_bytes: int = 32
    refresh_token_expire_days: int = 7
    conversation_inactive_hours: int = 24
    # 普通 API CORS 与 iframe parent origin 是两套安全边界，不能复用配置。
    cors_allowed_origins: str | None = None
    # 官网嵌入配置
    embed_enabled: bool = True
    embed_external_token_secret: str = Field(default=DEV_EMBED_EXTERNAL_TOKEN_SECRET, min_length=16)
    embed_external_token_issuer: str = "industrial-internet-mock"
    embed_external_token_audience: str = "agenthub"
    embed_session_expire_minutes: int = 10
    embed_session_cookie_name: str = DEFAULT_EMBED_SESSION_COOKIE_NAME
    embed_cookie_secure: bool = False
    embed_cookie_samesite: str = "lax"
    embed_cookie_domain: str | None = None
    embed_default_agent_code: str = "qa"
    embed_default_org_name: str = "官网嵌入用户"
    embed_allowed_parent_origins: str | None = None
    # Dify 集成配置
    dify_base_url: str | None = None
    dify_api_key: str | None = None
    # 火山引擎语音配置（新版控制台，使用 X-Api-Key）
    volc_audio_api_key: str | None = None
    volc_asr_ws_url: str = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream"
    volc_asr_resource_id: str = "volc.bigasr.sauc.duration"
    volc_asr_audio_format: str = "pcm"
    volc_asr_sample_rate: int = 16000
    volc_asr_language: str = "zh-CN"
    volc_tts_ws_url: str = "wss://openspeech.bytedance.com/api/v3/tts/unidirectional/stream"
    volc_tts_resource_id: str = "seed-tts-2.0"
    volc_tts_speaker: str | None = None
    volc_tts_audio_format: str = "mp3"
    volc_tts_sample_rate: int = 24000
    # CRM 线索推送：默认关闭，避免部署后意外外发；只允许官方测试或正式地址。
    crm_push_enabled: bool = False
    crm_base_url: str | None = None
    crm_client_id: str | None = None
    crm_client_secret: SecretStr | None = None
    crm_user_id: str | None = None
    crm_department_id: str | None = None
    crm_allowed_lead_statuses: str = "PROVISIONAL,IDENTIFIED,QUALIFIED"
    crm_request_timeout_seconds: float = Field(default=20.0, gt=0)
    crm_max_attempts: int = Field(default=5, ge=1, le=20)
    crm_retry_delay_seconds: int = Field(default=86400, ge=60, le=604800)
    crm_lease_seconds: int = Field(default=120, ge=30, le=3600)
    crm_uncertain_rearm_grace_seconds: int = Field(default=300, ge=60, le=86400)
    crm_batch_limit: int = Field(default=50, ge=1, le=1000)
    log_level: str = "INFO"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        # 配置校验失败时 Pydantic 默认会回显整个输入，可能带出 CRM 客户端密钥。
        hide_input_in_errors=True,
    )

    @property
    def embed_allowed_parent_origin_list(self) -> list[str]:
        if not self.embed_allowed_parent_origins:
            return []
        return [
            origin.strip()
            for origin in self.embed_allowed_parent_origins.split(",")
            if origin.strip()
        ]

    @property
    def cors_allowed_origin_list(self) -> list[str]:
        """解析普通 API CORS origin 白名单。

        该配置只用于浏览器跨域 API 访问，不控制 iframe 是否允许被父页面嵌入。
        iframe 的父页面白名单必须继续使用 ``EMBED_ALLOWED_PARENT_ORIGINS``。
        """
        if not self.cors_allowed_origins:
            return []
        return [origin.strip() for origin in self.cors_allowed_origins.split(",") if origin.strip()]

    @property
    def crm_allowed_lead_status_list(self) -> list[str]:
        return [
            status.strip().upper()
            for status in self.crm_allowed_lead_statuses.split(",")
            if status.strip()
        ]

    @model_validator(mode="after")
    def validate_cookie_names_and_production_secrets(self) -> "Settings":
        """校验 Cookie 名合法性，生产环境强校验关键密钥。

        覆盖签发 API Key、登录 token 以及（启用嵌入时）产业互联网 embed 验签密钥，
        避免生产误用代码内置的开发默认值导致凭证可被伪造。
        """
        self.auth_cookie_name = _validate_cookie_name("AUTH_COOKIE_NAME", self.auth_cookie_name)
        self.embed_session_cookie_name = _validate_cookie_name(
            "EMBED_SESSION_COOKIE_NAME",
            self.embed_session_cookie_name,
        )
        if self.embed_enabled and self.embed_session_cookie_name == self.auth_cookie_name:
            raise ValueError(
                "EMBED_SESSION_COOKIE_NAME must differ from AUTH_COOKIE_NAME when embed is enabled"
            )

        if self.environment.strip().lower() not in PRODUCTION_ENVIRONMENTS:
            pass
        else:
            _validate_production_secret("API_KEY_SIGNING_SECRET", self.api_key_signing_secret)
            _validate_production_secret("AUTH_TOKEN_SECRET", self.auth_token_secret)
            if self.embed_enabled:
                _validate_production_secret(
                    "EMBED_EXTERNAL_TOKEN_SECRET",
                    self.embed_external_token_secret,
                )

        self._validate_crm_push_config()
        return self

    def _validate_crm_push_config(self) -> None:
        """校验 CRM 地址与当前环境匹配，并保证启用时配置完整。

        CRM 凭据只能从服务器环境变量读取。测试/本地环境禁止指向正式地址，
        生产环境禁止指向测试地址，避免误把真实线索写入错误系统。
        """
        allowed_statuses = {item.value for item in LeadStatus}
        configured_statuses = self.crm_allowed_lead_status_list
        if not configured_statuses:
            raise ValueError("CRM_ALLOWED_LEAD_STATUSES must not be empty")
        invalid_statuses = sorted(set(configured_statuses) - allowed_statuses)
        if invalid_statuses:
            raise ValueError(
                "CRM_ALLOWED_LEAD_STATUSES contains unsupported values: "
                + ", ".join(invalid_statuses)
            )

        if not self.crm_base_url:
            if self.crm_push_enabled:
                raise ValueError("CRM_BASE_URL is required when CRM_PUSH_ENABLED is true")
            return

        # 领取后的最坏耗时包括：首次发起、401 后取新 Token、再次发起，共三次请求。
        # 租约短于这个上限时，任务可能在原进程仍等待响应时被另一个进程判为不确定。
        if self.crm_lease_seconds < self.crm_request_timeout_seconds * 3:
            raise ValueError(
                "CRM_LEASE_SECONDS must be at least three times "
                "CRM_REQUEST_TIMEOUT_SECONDS"
            )

        base_url = self.crm_base_url.strip().rstrip("/")
        is_production = self.environment.strip().lower() in PRODUCTION_ENVIRONMENTS
        allowed_base_urls = (
            {CRM_PRODUCTION_BASE_URL, CRM_PRODUCTION_INTERNAL_BASE_URL}
            if is_production
            else {CRM_TEST_BASE_URL}
        )
        if base_url not in allowed_base_urls:
            raise ValueError(
                "CRM_BASE_URL does not match the current environment; "
                f"expected one of: {', '.join(sorted(allowed_base_urls))}"
            )
        self.crm_base_url = base_url

        if self.crm_push_enabled:
            client_secret = (
                self.crm_client_secret.get_secret_value()
                if self.crm_client_secret is not None
                else None
            )
            required_fields = {
                "CRM_CLIENT_ID": self.crm_client_id,
                "CRM_CLIENT_SECRET": client_secret,
                "CRM_USER_ID": self.crm_user_id,
                "CRM_DEPARTMENT_ID": self.crm_department_id,
            }
            missing = [
                name
                for name, value in required_fields.items()
                if not value or not value.strip()
            ]
            if missing:
                raise ValueError(
                    "CRM push is enabled but required settings are missing: "
                    + ", ".join(missing)
                )


@lru_cache
def get_settings() -> Settings:
    return Settings()


def _validate_production_secret(name: str, value: str) -> None:
    normalized = value.strip()
    if normalized in INSECURE_EMBED_SECRET_VALUES:
        raise ValueError(f"{name} must be changed from the public development placeholder")
    if len(normalized) < PRODUCTION_EMBED_SECRET_MIN_LENGTH:
        raise ValueError(
            f"{name} must be at least {PRODUCTION_EMBED_SECRET_MIN_LENGTH} characters in production"
        )
    lowered = normalized.lower()
    if any(marker in lowered for marker in INSECURE_EMBED_SECRET_MARKERS):
        raise ValueError(f"{name} must not contain placeholder text in production")


def _validate_cookie_name(name: str, value: str) -> str:
    normalized = value.strip()
    if not normalized:
        raise ValueError(f"{name} must not be empty")
    if any(char in normalized for char in (";", ",", " ", "\t", "\r", "\n")):
        raise ValueError(f"{name} contains invalid cookie-name characters")
    return normalized
