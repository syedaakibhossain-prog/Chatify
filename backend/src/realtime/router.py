import asyncio
import logging
import uuid
from typing import Annotated, TypeAlias

from fastapi import APIRouter, Cookie, Depends, WebSocket, WebSocketDisconnect, status
from sqlalchemy.ext.asyncio import AsyncSession
from src.config import settings
from src.converseation.service import ConversationService
from src.database import get_db
from src.message.reposetory import MessageRepo
from src.message.service import MessageService
from src.realtime.auth import websocket_auth
from src.realtime.handler import RealTimeHandler
from src.realtime.manager import manager
from src.realtime.presence import (
    set_user_offline,
    set_user_online,
    touch_user_last_seen,
)
from src.realtime.schemas import outbound
from src.sharede_dependencies.shared_dep import (
    get_conversation_service,
    get_user_service,
)
from src.user.service import UserService

DbSession: TypeAlias = Annotated[AsyncSession, Depends(get_db)]
AccessToken: TypeAlias = Annotated[str | None, Cookie()]




# def get_user_service() -> UserService:
#     return UserService(UserRepo())


UserServiceDep: TypeAlias = Annotated[UserService, Depends(get_user_service)]


# def get_conversation_service(
#     user_ser: UserServiceDep,
# ) -> ConversationService:
#     return ConversationService(ConversetionRepo(
#         CacheService(get_redis)),
#         user_ser,
#         CacheService(get_redis)
#     )


ConversationServiceDep: TypeAlias = Annotated[
    ConversationService, Depends(get_conversation_service)
]

def _get_message_service(conn_ser:ConversationServiceDep) -> MessageService :
    msg_repo = MessageRepo()

    return MessageService(
        msg_repo,
        conn_ser
    )

MessageServiceDep : TypeAlias = Annotated[MessageService , Depends(_get_message_service)]





router = APIRouter(
    prefix="/v1/realtime",
    tags=["Realtime"]
)


async def _broadcast_presence(
    user_id: uuid.UUID,
    room_ids: list[uuid.UUID],
    is_online: bool,
    last_seen_iso: str,
) -> None:
    payload = outbound(
        "presence:update",
        user_id=str(user_id),
        is_online=is_online,
        last_seen=last_seen_iso,
    )
    for cid in room_ids:
        await manager.broadcast_to_conversation(
            conversation_id=cid,
            payload=payload,
            user_id=user_id,
        )


async def _presence_heartbeat(user_id: uuid.UUID) -> None:
    interval = max(5, settings.SECONDS_TO_SEND_USER_STATUS)
    while True:
        await asyncio.sleep(interval)
        await set_user_online(user_id)
        last_seen = await touch_user_last_seen(user_id)
        room_ids = await manager.rooms_for_user(user_id)
        if room_ids:
            await _broadcast_presence(
                user_id=user_id,
                room_ids=room_ids,
                is_online=True,
                last_seen_iso=last_seen.isoformat(),
            )


@router.websocket("/ws")
async def websocket_endpoint(
    ws: WebSocket,
    db: DbSession,
    access_token: AccessToken,
    conversation_service: ConversationServiceDep,
    message_service : MessageServiceDep,
) -> None:
    # 1. Authenticate BEFORE accept
    origin = ws.headers.get("origin")
    if (settings.ENVIRONMENT == "production" and not origin) or (
        origin is not None and not settings.is_origin_allowed(origin)
    ):
        await ws.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    user = await websocket_auth(db, ws, access_token)
    if user is None:
        return  # websocket_auth already closed the socket

    # 2. Accept
    await ws.accept()

    # 3. Register + join rooms + mark online
    is_first_connection = await manager.connect(user.id, ws)

    conversation_ids = await conversation_service.get_conversation_ids_for_user(
        db=db,
        user_id=user.id,
    ) or []
    await manager.join_conversation(user.id, conversation_ids)

    await set_user_online(user.id)
    last_seen = await touch_user_last_seen(user.id)

    # 4. Greeting
    await ws.send_json(outbound(
        "ready",
        user_id=str(user.id),
        conversations=[str(cid) for cid in conversation_ids],
    ))

    if is_first_connection and conversation_ids:
        await _broadcast_presence(
            user_id=user.id,
            room_ids=conversation_ids,
            is_online=True,
            last_seen_iso=last_seen.isoformat(),
        )

    heartbeat_task = asyncio.create_task(_presence_heartbeat(user.id))

    # 5. Main loop
    handler = RealTimeHandler(
        ws,
        conversation_service,
        message_service,
        db,
        user
    )

    try:
        while True:
            data = await ws.receive_json()

            if data.get("type") == "ping":
                await set_user_online(user.id)
                await ws.send_json(outbound("pong"))
                continue

            try:
                await handler.despatch(data)
            except Exception as exc:
                logging.getLogger(__name__).exception("WS handler error")
                await ws.send_json(outbound("error", detail=str(exc)))

    except WebSocketDisconnect:
        pass
    finally:
        heartbeat_task.cancel()
        await asyncio.gather(heartbeat_task, return_exceptions=True)

        is_last_connection, left_rooms = await manager.disconnect_with_rooms(user.id, ws)
        if is_last_connection:
            await set_user_offline(user.id)
            offline_last_seen = await touch_user_last_seen(user.id)
            if left_rooms:
                await _broadcast_presence(
                    user_id=user.id,
                    room_ids=left_rooms,
                    is_online=False,
                    last_seen_iso=offline_last_seen.isoformat(),
                )
