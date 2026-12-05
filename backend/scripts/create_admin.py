"""Create (or reset) a NEXUS platform admin login: `platform_admin` or `super_admin`.

    uv run poe create-admin --email admin@example.com --role platform_admin
    uv run poe create-admin --email root@example.com --role super_admin --write-to ../.creds.local

Admins live in one "NEXUS Platform" workspace (created on first use), never in a customer's workspace.
The password is random. Without --write-to it is printed once; with --write-to it is appended to that file
(keep the file out of git) and not printed. Running it again for the same email sets a new password and role.
"""

import argparse
import asyncio
import secrets
from pathlib import Path

from sqlalchemy import select

from app.core.security import hash_password
from app.core.tenancy import get_settings_for
from app.db import SessionLocal
from app.models.tenants import ADMIN_ROLES, Tenant, User

PLATFORM_WORKSPACE = "NEXUS Platform"


async def create_admin(email: str, role: str, full_name: str) -> str:
    """Create or update the admin; returns the new password."""
    password = secrets.token_urlsafe(12)
    async with SessionLocal() as session:
        tenant = await session.scalar(select(Tenant).where(Tenant.name == PLATFORM_WORKSPACE))
        if tenant is None:
            tenant = Tenant(name=PLATFORM_WORKSPACE)
            session.add(tenant)
            await session.flush()
            biz = await get_settings_for(session, tenant.id)
            biz.company_name = PLATFORM_WORKSPACE
            biz.onboarding_completed = True
            biz.agent_enabled = False
        user = await session.scalar(select(User).where(User.email == email))
        if user is None:
            user = User(tenant_id=tenant.id, email=email, password_hash="", full_name=full_name, role=role)
            session.add(user)
        elif user.role not in ADMIN_ROLES:
            raise SystemExit(f"{email} is a customer account; use another email for an admin.")
        user.password_hash = hash_password(password)
        user.role = role
        user.full_name = full_name
        user.banned_at = None
        await session.commit()
    return password


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--email", required=True)
    parser.add_argument("--role", required=True, choices=ADMIN_ROLES)
    parser.add_argument("--name", default="", help="full name (default: from the role)")
    parser.add_argument("--write-to", type=Path, help="append the login to this file instead of printing it")
    args = parser.parse_args(argv)
    email = args.email.strip().lower()
    name = args.name or ("Super Admin" if args.role == "super_admin" else "Platform Admin")
    password = asyncio.run(create_admin(email, args.role, name))
    if args.write_to:
        with args.write_to.open("a", encoding="utf-8") as fh:
            fh.write(f"\n# {name} ({args.role})\n")
            fh.write(f"{args.role}_email={email}\n{args.role}_password={password}\n")
        print(f"{args.role} {email} ready; password written to {args.write_to}")
    else:
        print(f"{args.role} {email} ready\n  password  {password}")


if __name__ == "__main__":
    main()
