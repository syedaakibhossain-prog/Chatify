"""
Verification tests for critical backend fixes using a real async SQLite
in-memory database and FastAPI route/service/repository instances.

Run with:
    .\\backend\\venv\\Scripts\\python.exe -m unittest test\\test_fixes.py -v
"""
import asyncio
import datetime
import os
import sys
import unittest
import uuid
from unittest.mock import AsyncMock

from fastapi import BackgroundTasks, Response
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

_TEST_DIR = os.path.dirname(os.path.abspath(__file__))
_BACKEND_DIR = os.path.normpath(os.path.join(_TEST_DIR, "..", "backend"))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"
os.environ["ENVIRONMENT"] = "development"

from src.authentication.routes import login, logout, refresh, register  # noqa: E402
from src.authentication.schemas import LoginRequest, UserRequest  # noqa: E402
from src.authentication.service import AuthService  # noqa: E402
from src.authentication.reposetory import UserRepository  # noqa: E402
from src.authentication.utiles import create_access_token  # noqa: E402
from src.cache.cache import CacheService, _local_cache  # noqa: E402
from src.config import Settings, settings  # noqa: E402
from src.converseation.reposetory import ConversetionRepo  # noqa: E402
from src.converseation.service import ConversationService  # noqa: E402
from src.database import BaseModel  # noqa: E402
from src.main import app  # noqa: E402
from src.message.reposetory import MessageRepo  # noqa: E402
from src.model import Conversation, Message, User  # noqa: E402
from src.realtime.handler import RealTimeHandler  # noqa: E402
from src.realtime.manager import manager  # noqa: E402
from src.realtime.presence import (  # noqa: E402
    get_online_user_ids,
    set_user_offline,
    set_user_online,
    touch_user_last_seen,
)
from src.user.reposetory import UserRepo  # noqa: E402
from src.user.service import UserService  # noqa: E402


class FakeRedis:
    """Minimal async Redis stub for CacheService testing."""

    def __init__(self) -> None:
        self.store: dict[str, str] = {}

    async def get(self, key: str):
        return self.store.get(key)

    async def set(self, key: str, value: str, ex: int | None = None):
        self.store[key] = value
        return True

    async def mget(self, keys: list[str]):
        return [self.store.get(k) for k in keys]

    async def delete(self, key: str):
        self.store.pop(key, None)
        return 1


class TestConfigFixes(unittest.TestCase):
    def test_cookie_defaults_dev_vs_prod(self):
        dev = Settings(ENVIRONMENT="development")
        self.assertFalse(dev.cookie_secure)
        self.assertEqual(dev.cookie_samesite, "lax")

        prod = Settings(
            ENVIRONMENT="production",
            JWT_ACCESS_SECRET_KEY="a" * 32,
            JWT_REFRESH_SECRET_KEY="b" * 32,
        )
        self.assertTrue(prod.cookie_secure)
        self.assertEqual(prod.cookie_samesite, "none")

    def test_render_env_without_optional_auth_tuning_vars(self):
        # Simulates Render where .env is absent and only secrets/URLs are set
        render_like = Settings(
            _env_file=None,
            ENVIRONMENT="production",
            DATABASE_URL="postgresql://user:pass@host/db",
            JWT_ACCESS_SECRET_KEY="a" * 32,
            JWT_REFRESH_SECRET_KEY="b" * 32,
        )
        self.assertEqual(render_like.ENCRYPTION_ALGORITHM, "HS256")
        self.assertEqual(render_like.ACCESS_TOKEN_EXPIRE_MINUTES, 30)
        self.assertEqual(render_like.REFRESH_TOKEN_EXPIRE_MINUTES, 43200)

    def test_origin_allowed_matches_cors_rules(self):
        s = Settings(ALLOWED_ORIGINS="https://chatify.example.com")
        self.assertTrue(s.is_origin_allowed("https://chatify.example.com"))
        self.assertTrue(s.is_origin_allowed("http://localhost:5173"))
        self.assertTrue(s.is_origin_allowed("http://127.0.0.1:3000"))
        self.assertTrue(s.is_origin_allowed("exp://192.168.1.5:8081"))
        self.assertFalse(s.is_origin_allowed("https://evil.example.com"))
        self.assertFalse(s.is_origin_allowed(None))

    def test_user_router_prefix(self):
        paths = set(app.openapi()["paths"].keys())
        self.assertIn("/api/v1/users/search", paths)
        self.assertNotIn("/user/search", paths)


class TestBackendFixesWithDb(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        _local_cache.clear()
        self.engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        async with self.engine.begin() as conn:
            await conn.run_sync(BaseModel.metadata.create_all)
        self.session_factory = async_sessionmaker(
            bind=self.engine,
            class_=AsyncSession,
            expire_on_commit=False,
        )

    async def asyncTearDown(self):
        _local_cache.clear()
        await self.engine.dispose()

    async def test_auth_cookies_and_refresh_max_age(self):
        async with self.session_factory() as db:
            auth_service = AuthService(UserRepository())

            reg_resp = Response()
            reg_out = await register(
                user_request=UserRequest(
                    username="alice",
                    email="alice@example.com",
                    password="password123",
                ),
                response=reg_resp,
                db=db,
                auth_service=auth_service,
            )
            self.assertEqual(reg_out.username, "alice")
            self.assertFalse(hasattr(reg_out, "acces_token"))

            login_resp = Response()
            login_out = await login(
                login_request=LoginRequest(
                    email="alice@example.com",
                    password="password123",
                ),
                response=login_resp,
                db=db,
                auth_service=auth_service,
            )
            self.assertEqual(login_out.user_id, reg_out.user_id)

            set_cookies = login_resp.headers.getlist("set-cookie")
            refresh_header = next(h for h in set_cookies if h.startswith("refresh_token="))
            refresh_val = refresh_header.split(";", 1)[0].split("=", 1)[1]

            refresh_resp = Response()
            await refresh(
                response=refresh_resp,
                db=db,
                auth_service=auth_service,
                refresh_token=refresh_val,
            )
            refreshed_cookie = refresh_resp.headers.get("set-cookie", "")
            expected_max_age = f"Max-Age={settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60}"
            self.assertIn(expected_max_age, refreshed_cookie)

            logout_resp = Response()
            await logout(logout_resp)
            del_headers = logout_resp.headers.getlist("set-cookie")
            self.assertEqual(len(del_headers), 2)
            for hdr in del_headers:
                self.assertIn("Max-Age=0", hdr)

    async def test_user_cache_hit_returns_user_results(self):
        redis = FakeRedis()
        cache = CacheService(redis)

        async with self.session_factory() as db:
            user = User(
                username="bob",
                email="bob@example.com",
                hashed_password="hash",
            )
            db.add(user)
            await db.commit()
            await db.refresh(user)

            bg = BackgroundTasks()
            repo = UserRepo(cahe_ser=cache, background_task=bg)
            svc = UserService(repo=repo, cache_ser=cache)

            # First lookup populates BackgroundTasks
            first = await svc.fun_search_user_by_id(db, user.id)
            self.assertEqual(first.id, user.id)
            self.assertEqual(first.username, "bob")

            # Run background task to populate cache
            await bg()

            # Simulate cold local cache, warm Redis (returns JSON dict)
            _local_cache.clear()
            second = await svc.fun_search_user_by_id(db, user.id)
            self.assertEqual(second.id, user.id)
            self.assertEqual(second.username, "bob")

    async def test_conversation_pair_uniqueness_and_updated_at_bump(self):
        redis = FakeRedis()
        cache = CacheService(redis)

        async with self.session_factory() as db:
            u1 = User(username="u1", email="u1@example.com", hashed_password="h")
            u2 = User(username="u2", email="u2@example.com", hashed_password="h")
            u3 = User(username="u3", email="u3@example.com", hashed_password="h")
            db.add_all([u1, u2, u3])
            await db.commit()
            await db.refresh(u1)
            await db.refresh(u2)
            await db.refresh(u3)
            u1_id, u2_id, u3_id = u1.id, u2.id, u3.id

            conv_repo = ConversetionRepo(cache)
            c12 = await conv_repo.create_conversation_with_member(
                db, f"{min(u1_id, u2_id)}:{max(u1_id, u2_id)}", [u1_id, u2_id]
            )
            # Duplicate pair_key recovers gracefully instead of creating a duplicate
            c12_dup = await conv_repo.create_conversation_with_member(
                db, f"{min(u1_id, u2_id)}:{max(u1_id, u2_id)}", [u1_id, u2_id]
            )
            self.assertEqual(c12.id, c12_dup.id)

            c13 = await conv_repo.create_conversation_with_member(
                db, f"{min(u1_id, u3_id)}:{max(u1_id, u3_id)}", [u1_id, u3_id]
            )

            # Set c12.updated_at in the past so order is deterministic on SQLite 1s timestamps
            from sqlalchemy import update
            past = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=30)
            await db.execute(
                update(Conversation).where(Conversation.id == c12.id).values(updated_at=past)
            )
            await db.commit()

            # Initially c13 is newer than c12
            convs = await conv_repo.get_conversation_list_with_partners(db, u1_id)
            self.assertEqual([row[0] for row in convs], [c13.id, c12.id])

            # Sending a message in c12 bumps its updated_at above c13
            msg_repo = MessageRepo()
            sent = await msg_repo.send_message(
                db,
                Message(conversation_id=c12.id, sender_id=u1_id, content="bump!"),
            )
            self.assertFalse(sent.is_read)

            convs_after = await conv_repo.get_conversation_list_with_partners(db, u1_id)
            self.assertEqual([row[0] for row in convs_after], [c12.id, c13.id])

    async def test_message_pagination_and_ordering(self):
        async with self.session_factory() as db:
            u1 = User(username="m1", email="m1@example.com", hashed_password="h")
            db.add(u1)
            await db.commit()
            await db.refresh(u1)

            conv = Conversation(pair_key=f"{u1.id}:other")
            db.add(conv)
            await db.commit()
            await db.refresh(conv)

            base = datetime.datetime(2026, 1, 1, 12, 0, tzinfo=datetime.timezone.utc)
            for i in range(5):
                db.add(
                    Message(
                        conversation_id=conv.id,
                        sender_id=u1.id,
                        content=f"msg-{i}",
                        created_at=base + datetime.timedelta(seconds=i),
                        is_read=(i % 2 == 0),
                    )
                )
            await db.commit()

            msg_repo = MessageRepo()
            page1 = await msg_repo.fecth_messages(db, conv.id, limit=3)
            self.assertTrue(page1.has_more)
            self.assertEqual([m.content for m in page1.messages], ["msg-2", "msg-3", "msg-4"])
            self.assertEqual([m.is_read for m in page1.messages], [True, False, True])

            page2 = await msg_repo.fecth_messages(
                db, conv.id, limit=3, before=page1.messages[0].created_at
            )
            self.assertFalse(page2.has_more)
            self.assertEqual([m.content for m in page2.messages], ["msg-0", "msg-1"])

            serialized = RealTimeHandler._serialize(page1.messages[0])
            self.assertIn("is_read", serialized)
            self.assertTrue(serialized["is_read"])

    async def test_presence_tracking_last_seen_and_conversation_list(self):
        redis = FakeRedis()
        cache = CacheService(redis)

        async with self.session_factory() as db:
            alice = User(username="palice", email="palice@example.com", hashed_password="h")
            bob = User(username="pbob", email="pbob@example.com", hashed_password="h")
            db.add_all([alice, bob])
            await db.commit()
            await db.refresh(alice)
            await db.refresh(bob)

            conv_repo = ConversetionRepo(cache)
            await conv_repo.create_conversation_with_member(
                db, f"{min(alice.id, bob.id)}:{max(alice.id, bob.id)}", [alice.id, bob.id]
            )

            # Redis presence set / mget / delete
            await set_user_online(bob.id, redis_client=redis)
            online = await get_online_user_ids([bob.id], local_online=set(), redis_client=redis)
            self.assertEqual(online, {bob.id})
            await set_user_offline(bob.id, redis_client=redis)
            offline = await get_online_user_ids([bob.id], local_online=set(), redis_client=redis)
            self.assertEqual(offline, set())

            # Update last_seen using short-lived session factory
            old_last_seen = bob.last_seen
            await asyncio.sleep(0.01)
            touched = await touch_user_last_seen(bob.id, session_factory=self.session_factory)
            await db.refresh(bob)
            self.assertGreaterEqual(
                bob.last_seen.replace(tzinfo=datetime.timezone.utc),
                old_last_seen.replace(tzinfo=datetime.timezone.utc),
            )
            self.assertIsNotNone(touched)

            # Conversation list reports partner is_online via Manager + last_seen
            user_repo = UserRepo(cahe_ser=cache, background_task=None)
            user_svc = UserService(repo=user_repo, cache_ser=cache)
            conv_svc = ConversationService(conv_repo, user_svc, cache)
            alice_token = create_access_token(alice.id)

            fake_bob_ws = AsyncMock()
            await manager.connect(bob.id, fake_bob_ws)
            try:
                list_online = await conv_svc.get_coversation_list(db, alice_token)
                self.assertEqual(len(list_online), 1)
                self.assertEqual(list_online[0].other_user_id, bob.id)
                self.assertTrue(list_online[0].is_online)
                self.assertIsNotNone(list_online[0].last_seen)
            finally:
                await manager.disconnect(bob.id, fake_bob_ws)

            list_offline = await conv_svc.get_coversation_list(db, alice_token)
            self.assertFalse(list_offline[0].is_online)


if __name__ == "__main__":
    unittest.main()
