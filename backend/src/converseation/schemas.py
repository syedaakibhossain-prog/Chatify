import datetime
import uuid

from pydantic import BaseModel, ConfigDict


class ConversationId(BaseModel):
    id : uuid.UUID

class Conversations(BaseModel):
    converseton_ids : list[ConversationId]

class ConversationResponse(ConversationId):
    other_username: str
    other_user_id: uuid.UUID | None = None
    is_online: bool = False
    last_seen: datetime.datetime | None = None

class ConversationDetail(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    created_at: datetime.datetime
    updated_at: datetime.datetime
