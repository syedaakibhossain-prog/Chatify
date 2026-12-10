import datetime
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from src.message.schemas import MessageOut, Messages
from src.model import Conversation, Message


class MessageRepo:
    """
    Data access layer for Message records.

    Provides async methods to persist new messages and retrieve
    paginated messages belonging to a specific conversation.
    """

    async def send_message(
        self,
        db: AsyncSession,
        message: Message,
    ) -> MessageOut:
        """
        Persists a new Message to the database, bumps the parent conversation's
        updated_at timestamp, and returns the serialized message.
        """
        db.add(message)
        await db.execute(
            update(Conversation)
            .where(Conversation.id == message.conversation_id)
            .values(updated_at=func.now())
        )
        await db.commit()
        await db.refresh(message)

        return MessageOut(
            id=message.id,
            conversation_id=message.conversation_id,
            sender_id=message.sender_id,
            content=message.content,
            message_type=message.message_type,
            created_at=message.created_at,
            is_read=bool(message.is_read),
            is_deleted=message.is_deleted,
        )

    async def fecth_messages(
        self,
        db: AsyncSession,
        conversation_id: uuid.UUID,
        limit: int = 100,
        before: datetime.datetime | None = None,
    ) -> Messages:
        """
        Retrieves messages in a given conversation in chronological order,
        supporting cursor-based pagination via `before` and `limit`.
        """
        stmt = select(Message).where(Message.conversation_id == conversation_id)
        if before is not None:
            stmt = stmt.where(Message.created_at < before)

        stmt = stmt.order_by(Message.created_at.desc()).limit(limit + 1)
        query = await db.execute(stmt)
        rows = list(query.scalars().all())

        has_more = len(rows) > limit
        rows = rows[:limit]
        rows.reverse()

        return Messages(
            messages=[
                MessageOut(
                    id=m.id,
                    conversation_id=m.conversation_id,
                    sender_id=m.sender_id,
                    content=m.content,
                    message_type=m.message_type,
                    created_at=m.created_at,
                    is_read=bool(m.is_read),
                    is_deleted=m.is_deleted,
                )
                for m in rows
            ],
            has_more=has_more,
        )
