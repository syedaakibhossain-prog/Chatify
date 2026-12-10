import datetime
import uuid

from pydantic import BaseModel, ConfigDict


class ConversationId(BaseModel):
    id : uuid.UUID

class Conversations(BaseModel):
    converseton_ids : list[ConversationId]

class ConversationResponse(ConversationId):
    other_username: str

class ConversationDetail(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    created_at: datetime.datetime
    updated_at: datetime.datetime
