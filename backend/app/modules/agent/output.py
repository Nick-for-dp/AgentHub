"""平台归一化输出抽象。

该模块定义 AgentHub 自有的归一化输出类型，屏蔽底层 runtime provider（如 Dify）
的专有输出结构。业务层（handler、后处理器、调用记录快照组装）统一依赖
``NormalizedAgentOutput``，不直接 import ``app.integrations.dify.*``。

问答 handler 内部调用 Dify 的 ``normalize_dify_final_output`` 并把结果转换为
``NormalizedAgentOutput``，对 endpoint 和后处理器隐藏 provider 来源。
"""

from typing import Any

from pydantic import BaseModel, Field, field_validator

# 推荐追问的平台侧上限：最多 3 条、单条最多 60 字（与 ADR-024 一致）。
MAX_SUGGESTED_QUESTIONS = 3
MAX_SUGGESTED_QUESTION_LENGTH = 60


class AgentFollowupDecision(BaseModel):
    """追问决策，由 runtime 输出经 handler 归一化后供平台消费。

    字段语义与 Dify 输出契约一致，但类型属于平台自有，不依赖 Dify 包。
    """

    should_ask_followup: bool = False
    next_missing_field: str | None = None
    target_lead_id: str | None = None
    followup_goal: str | None = None
    followup_hint: str | None = None
    reason: str = ""


class NormalizedAgentOutput(BaseModel):
    """平台统一的 Agent 输出归一化结构。

    问答类 Agent 在流结束后把 runtime 最终输出归一化为本类型，供后处理器
    （线索收集等）和调用记录快照消费。非问答类 Agent 若未来需要后续处理，
    也应产出同一结构。
    """

    text: str
    lead_deltas: list[dict[str, Any]] = Field(default_factory=list)
    followup_decision: AgentFollowupDecision = Field(default_factory=AgentFollowupDecision)
    suggested_questions: list[str] = Field(default_factory=list)

    @field_validator("suggested_questions", mode="before")
    @classmethod
    def _normalize_suggested_questions(cls, value: Any) -> list[str]:
        """统一收敛推荐追问：仅保留字符串、去空白、截断、去重、最多 3 条。

        这是全平台唯一不变量，所有 handler 共用：即使 provider 工作流被替换或
        prompt 漂移，平台输出契约仍然稳定。顺序是先截断再去重，避免长文本被
        截成相同前缀后仍重复展示。
        """
        if not isinstance(value, list):
            return []
        normalized: list[str] = []
        seen: set[str] = set()
        for item in value:
            if not isinstance(item, str):
                continue
            text = item.strip()[:MAX_SUGGESTED_QUESTION_LENGTH]
            if not text or text in seen:
                continue
            seen.add(text)
            normalized.append(text)
            if len(normalized) == MAX_SUGGESTED_QUESTIONS:
                break
        return normalized

    def to_public_dict(self) -> dict[str, Any]:
        """生成写入调用记录快照和前端可读的公开字典。"""
        return {
            "text": self.text,
            "lead_deltas": self.lead_deltas,
            "followup_decision": self.followup_decision.model_dump(),
            "suggested_questions": self.suggested_questions,
        }