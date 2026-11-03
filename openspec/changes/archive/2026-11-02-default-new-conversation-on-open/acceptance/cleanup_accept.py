"""清理 4.3 验收产生的临时会话。用法：python cleanup_accept.py <id> [<id>]

数据库连接信息全部来自环境变量：
ACCEPT_DB_HOST（默认 127.0.0.1）、ACCEPT_DB_PORT（默认 3306）、
ACCEPT_DB_USER（默认 root）、ACCEPT_DB_PASSWORD（必填）、ACCEPT_DB_NAME（默认 agenthub）。
"""

from __future__ import annotations

import os
import sys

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
)


def main() -> None:
    ids = sys.argv[1:]
    if not ids:
        print("no ids given")
        return
    conn = pymysql.connect(**DSN, autocommit=True)
    cur = conn.cursor()
    for conversation_id in ids:
        cur.execute("DELETE FROM conversation_message WHERE conversation_id = %s", (conversation_id,))
        cur.execute("DELETE FROM conversation WHERE id = %s", (conversation_id,))
    conn.close()
    print(f"cleaned: {', '.join(ids)}")


if __name__ == "__main__":
    main()
