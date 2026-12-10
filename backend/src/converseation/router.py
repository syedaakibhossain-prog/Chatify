import uuid
from typing import Annotated, TypeAlias

from fastapi import APIRouter, Cookie, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from src.converseation.schemas import ConversationDetail, ConversationResponse
from src.converseation.service import ConversationService
from src.database import get_db
from src.dependences import resolve_user_from_token
from src.model import Conversation
from src.realtime.manager import manager
from src.realtime.schemas import outbound
from src.redis.ratelimiter import rate_limit
from src.redis.ratelimits import CONVERSATION_CREATE, CONVERSATION_LIST
from src.sharede_dependencies.shared_dep import (
    get_conversation_service,
    get_user_service,
)
from src.user.service import UserService

router = APIRouter(
    prefix="/api/v1/conversation",
    tags=["conversation"]
)

Dbsession = Annotated[AsyncSession , Depends(get_db)]

AccessToken : TypeAlias = Annotated[str | None , Cookie()]

# def get_user_service() -> UserService:
#     user_repo = UserRepo()
#
#     return UserService(
#         user_repo
#     )

user_service = Annotated[UserService , Depends(get_user_service)]

# def get_conversation_service(service:user_service) -> ConversationService:
#     coversation_repo = ConversetionRepo(
#         CacheService(
#             get_redis(
#                 RedisClient()
#             )
#         )
#     )
#
#     return ConversationService(
#         coversation_repo,
#         service,
#         CacheService(
#             get_redis(
#                 RedisClient()
#             )
#         )
#     )

conversation = Annotated[ConversationService , Depends(get_conversation_service)]

@router.post("/" , response_model=ConversationResponse, dependencies=[Depends(rate_limit("conversation:create", CONVERSATION_CREATE))])
async def create_conversation(
    db:Dbsession,
    user_id:uuid.UUID,
    service:conversation,
    access_token:AccessToken = None,
) -> ConversationResponse | None:

    if access_token is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="ACCESS TOKEN NoT PROVIDED"
        )

    sender = await resolve_user_from_token(
        db,
        access_token
    )
    if sender is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="NOT AUTHORIZE"
        )
    response = await service.create_conversation_with_member(
        db,
        user_id,
        sender.id
    )

    if response:
        # Tell the other user (Bob) about the new conversation in real-time
        # so their sidebar updates without a refresh.
        await manager.join_conversation(user_id, [response.id])
        await manager.send_to_user(
            user_id,
            outbound(
                "conversation:new",
                id=str(response.id),
                other_username=sender.username,  # from Bob's perspective Alice started it
                other_user_id=str(sender.id),
                is_online=await manager.is_online(sender.id),
                last_seen=sender.last_seen.isoformat() if sender.last_seen else None,
            )
        )
        # Also make sure the creator (Alice) is in the room
        await manager.join_conversation(sender.id, [response.id])

    return response

@router.get("/" , response_model=list[ConversationResponse], dependencies=[Depends(rate_limit("conversation:list", CONVERSATION_LIST))])
async def list_my_conversession(
    db:Dbsession,
    service:conversation,
    access_token:AccessToken = None,
) -> list[ConversationResponse]:
    if access_token is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="ACCESS TOKEN NOT PROVIDED"
        )
    return await service.get_coversation_list(
        db,
        access_token
    )

@router.get("/{conversation_id}" , response_model=ConversationDetail, dependencies=[Depends(rate_limit("conversation:get", CONVERSATION_LIST))])
async def get_conversation(
    db:Dbsession,
    conversation_id:uuid.UUID,
    service:conversation,
    access_token:AccessToken = None,
) -> Conversation | None:

    if access_token is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="ACCESS TOKEN NOT PROVIDED"
        )

    return await service.get_conversation(
        db,
        access_token,
        conversation_id
    )
