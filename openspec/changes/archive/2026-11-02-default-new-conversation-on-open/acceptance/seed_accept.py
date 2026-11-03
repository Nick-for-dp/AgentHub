"""为 4.3 人工验收准备三条临时会话（A/B/C），可重复执行：先清掉旧的验收会话再重建。

数据库连接信息全部来自环境变量：
ACCEPT_DB_HOST（默认 127.0.0.1）、ACCEPT_DB_PORT（默认 3306）、
ACCEPT_DB_USER（默认 root）、ACCEPT_DB_PASSWORD（必填）、ACCEPT_DB_NAME（默认 agenthub）。
"""

from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timedelta

import pymysql


def _require_env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        raise SystemExit(f"缺少环境变量 {name}")
    return value


DSN = dict(
    host=os.environ.get("ACCEPT_DB_HOST", "127.0.0.1"),
    port=int(os.environ.get("ACCEPT_DB_PORT", "3306")),
    user=os.environ.get("ACCEPT_DB_USER", "root"),
    password=_require_env("ACCEPT_DB_PASSWORD"),
    database=os.environ.get("ACCEPT_DB_NAME", "agenthub"),
    charset="utf8mb4",
    autocommit=True,
)
USER_ID = "01a0c1e8-1303-729b-a3dd-0aa6784a0c46"  # 张三（外部客户）
ORG_UNIT_ID = "01a0c1e8-121d-7c5a-85cc-286af11ee0f9"


def main() -> None:
    conn = pymysql.connect(**DSN)
    cur = conn.cursor()
    cur.execute("SELECT id FROM agent WHERE code = 'qa'")
    agent_id = cur.fetchone()[0]

    cur.execute("SELECT id FROM conversation WHERE title LIKE '验收临时会话-%'")
    for (old_id,) in cur.fetchall():
        cur.execute("DELETE FROM conversation_message WHERE conversation_id = %s", (old_id,))
        cur.execute("DELETE FROM conversation WHERE id = %s", (old_id,))

    now = datetime.now().replace(microsecond=0)
    created: dict[str, str] = {}
    for index, suffix in enumerate(("A", "B", "C"), start=1):
        conversation_id = str(uuid.uuid4())
        created[f"conversation_{suffix.lower()}"] = conversation_id
        stamp = now - timedelta(minutes=10 - index)
        cur.execute(
            "INSERT INTO conversation (id, agent_id, agent_code, user_id, org_unit_id, title,"
            " provider, provider_conversation_id, status, last_message_at, created_at, updated_at)"
            " VALUES (%s, %s, 'qa', %s, %s, %s, 'DIFY', NULL, 'ACTIVE', %s, %s, %s)",
            (conversation_id, agent_id, USER_ID, ORG_UNIT_ID, f"验收临时会话-{suffix}", stamp, stamp, stamp),
        )
        for sequence_no, role, content in (
            (1, "USER", f"验收临时会话-{suffix} 的提问"),
            (2, "ASSISTANT", f"验收临时会话-{suffix} 的回答"),
        ):
            cur.execute(
                "INSERT INTO conversation_message (id, conversation_id, sequence_no, role, content,"
                " thought, steps, provider_message_id, invocation_record_id, status,"
                " created_at, updated_at)"
                " VALUES (%s, %s, %s, %s, %s, NULL, %s, NULL, NULL, 'COMPLETED', %s, %s)",
                (
                    str(uuid.uuid4()),
                    conversation_id,
                    sequence_no,
                    role,
                    content,
                    json.dumps([], ensure_ascii=False),
                    stamp,
                    stamp,
                ),
            )
    conn.close()
    print(json.dumps(created))


if __name__ == "__main__":
    main()
