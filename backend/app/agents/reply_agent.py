"""Inbound conversational reply agent (P3-4).

The stable part (prompt + company settings) goes first. The conversation follows; every customer message is
untrusted and wrapped in <lead_message> tags. The per-request part (detected intent and the matching knowledge
snippets, also untrusted) is attached to the last customer message.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from app.agents.llm import LLMProviderError, ModelTier, ToolSpec, llm_structured, llm_tool_loop
from app.core.tracing import RunContext
from app.models.tenants import BusinessSettings
from app.schemas.agent_io import ReplyClassification

PROMPT_VERSION = "reply_agent@2"
SYSTEM = (Path(__file__).parent / "prompts" / "reply_agent.md").read_text(encoding="utf-8")


class DraftedReply(BaseModel):
    reply_text: str = Field(min_length=2, max_length=1500)


def wrap_untrusted(tag: str, text: str) -> str:
    """Wrap untrusted text in <tag>…</tag>; a closing tag inside the text cannot end the block early."""
    safe = text.replace(f"</{tag}>", f"</ {tag}>")
    return f"<{tag}>\n{safe}\n</{tag}>"


def build_conversation(recent_messages: list[dict[str, str]], request_note: str) -> list[dict[str, str]]:
    """The last 8 messages as chat turns; customer messages wrapped, the request note on the last turn."""
    convo = [
        {"role": "assistant", "content": m["body"]}
        if m.get("direction") == "outbound"
        else {"role": "user", "content": wrap_untrusted("lead_message", m["body"])}
        for m in recent_messages[-8:]
        if m.get("body")
    ]
    if convo and convo[-1]["role"] == "user":
        convo[-1] = {"role": "user", "content": f"{convo[-1]['content']}\n\n{request_note}"}
    else:
        convo.append({"role": "user", "content": request_note})
    return convo


async def draft_reply(
    run: RunContext,
    *,
    settings: BusinessSettings,
    classification: ReplyClassification,
    recent_messages: list[dict[str, str]],
    knowledge_snippets: str,
    tools: list[ToolSpec] | None = None,
    lead_id: Any = None,
) -> str:
    """Draft a grounded WhatsApp reply using tool-loop (falling back to structured if tools unsupported)."""
    context_block = (
        f"company_name: {settings.company_name}\n"
        f"language: {settings.language}\n"
        f"tone: {settings.tone}\n"
        f"allowed_offers: {settings.allowed_offers}\n"
        f"max_discount_percent: {settings.max_discount_percent}\n"
        f"products: {settings.products or []}"
    )
    request_note = (
        f"detected_intent: {classification.intent.value}\n"
        + wrap_untrusted("knowledge_snippets", knowledge_snippets or "(none)")
        + "\n\nWrite the next WhatsApp reply to the customer."
    )
    convo = build_conversation(recent_messages, request_note)

    if tools:
        try:
            loop_res = await llm_tool_loop(
                run,
                name="reply_agent.reply",
                tier=ModelTier.SMART,
                system=SYSTEM,
                cached_context=context_block,
                messages=convo,
                tools=tools,
                effort="low",
                max_iterations=3,
                lead_id=lead_id,
            )
            if loop_res.final_text.strip():
                return loop_res.final_text.strip()
        except LLMProviderError:
            pass

    user_prompt = "Conversation (oldest first):\n" + "\n".join(
        f"- {m['role']}: {m['content']}" for m in convo
    )
    res = await llm_structured(
        run,
        name="reply_agent.reply_structured",
        tier=ModelTier.SMART,
        effort="low",
        system=SYSTEM,
        cached_context=context_block,
        user=user_prompt,
        output_model=DraftedReply,
        max_tokens=700,
        lead_id=lead_id,
    )
    return res.reply_text.strip()
