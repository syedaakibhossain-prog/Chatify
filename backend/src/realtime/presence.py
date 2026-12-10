import datetime
import logging
import uuid

import redis.asyncio as redis_async
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from src.config import settings
from src.database import SessionLocal
from src.model import User
from src.redis.redisClient import RedisClient

logger = logging.getLogger("chatify")

PRESENCE_KEY_PREFIX = "presence:user:"


def _presence_key(user_id: uuid.UUID) -> str:
    return f"{PRESENCE_KEY_PREFIX}{user_id}"


def _presence_ttl() -> int:
    return max(60, settings.SECONDS_TO_SEND_USER_STATUS * 2)


async def set_user_online(
    user_id: uuid.UUID,
    redis_client: redis_async.Redis | None = None,
) -> None:
    """Marks a user online in Redis with a TTL tied to SECONDS_TO_SEND_USER_STATUS."""
    client = redis_client or RedisClient.get()
    try:
        await client.set(_presence_key(user_id), "1", ex=_presence_ttl())
    except Exception:
        logger.warning("presence.redis.set_online_failed user_id=%s", user_id, exc_info=True)


async def set_user_offline(
    user_id: uuid.UUID,
    redis_client: redis_async.Redis | None = None,
) -> None:
    """Removes a user's online presence key from Redis."""
    client = redis_client or RedisClient.get()
    try:
        await client.delete(_presence_key(user_id))
    except Exception:
        logger.warning("presence.redis.set_offline_failed user_id=%s", user_id, exc_info=True)


async def get_online_user_ids(
    user_ids: list[uuid.UUID],
    local_online: set[uuid.UUID],
    redis_client: redis_async.Redis | None = None,
) -> set[uuid.UUID]:
    """
    Returns the subset of user_ids currently online, combining in-memory
    WebSocket state with Redis presence keys.
    """
    online = set(local_online)
    remaining = [uid for uid in user_ids if uid not in online]
    if not remaining:
        return online

    client = redis_client or RedisClient._client
    if client is None:
        return online

    try:
        keys = [_presence_key(uid) for uid in remaining]
        values = await client.mget(keys)
        for uid, val in zip(remaining, values, strict=False):
            if val:
                online.add(uid)
    except Exception:
        logger.warning("presence.redis.mget_failed", exc_info=True)

    return online


async def touch_user_last_seen(
    user_id: uuid.UUID,
    session_factory: async_sessionmaker[AsyncSession] = SessionLocal,
) -> datetime.datetime:
    """
    Updates User.last_seen to the current UTC timestamp using a short-lived
    database session and returns the updated timestamp.
    """
    now = datetime.datetime.now(datetime.timezone.utc)
    try:
        async with session_factory() as db:
            await db.execute(
                update(User)
                .where(User.id == user_id)
                .values(last_seen=now)
            )
            await db.commit()
    except Exception:
        logger.warning("presence.db.touch_last_seen_failed user_id=%s", user_id, exc_info=True)
    return now
