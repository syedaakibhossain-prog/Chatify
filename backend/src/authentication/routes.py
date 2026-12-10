from typing import Annotated

from fastapi import (
    APIRouter,
    Cookie,
    Depends,
    HTTPException,
    Response,
    status,
)
from sqlalchemy.ext.asyncio import AsyncSession
from src.authentication.reposetory import (
    UserRepository,
)
from src.authentication.schemas import (
    LoginRequest,
    UserRequest,
    UserResponse,
)
from src.authentication.service import (
    AuthService,
)
from src.config import settings
from src.database import get_db
from src.dependences import get_user
from src.model import User
from src.redis.ratelimiter import rate_limit
from src.redis.ratelimits import AUTH_LOGIN, AUTH_REFRESH, AUTH_REGISTER

router = APIRouter(
    prefix="/api/v1/auth",
    tags=["Authentication"],
)



def get_auth_service() -> AuthService:

    repository = UserRepository()

    return AuthService(
        repository
    )




def set_access_cookie(
    response: Response,
    access_token: str,
) -> None:
    response.set_cookie(
        key="access_token",
        value=access_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


def set_auth_cookies(
    response: Response,
    access_token: str,
    refresh_token: str,
) -> None:
    set_access_cookie(response, access_token)

    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
        max_age=settings.REFRESH_TOKEN_EXPIRE_MINUTES * 60,
    )




@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("auth:register", AUTH_REGISTER))],
)
async def register(
    user_request: UserRequest,
    response: Response,
    db:Annotated[AsyncSession , Depends(get_db)],
    auth_service: Annotated[AuthService , Depends(get_auth_service)],
):

    user , access_token , refresh_token = await auth_service.register_user(
        user_request,
        db,
    )
    set_auth_cookies(
        response,
        access_token,
        refresh_token,
    )

    return UserResponse(
        user_id=user.id,
        username=user.username,
        email=user.email,
    )




@router.post(
    "/login",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(rate_limit("auth:login", AUTH_LOGIN))],
)
async def login(
    login_request: LoginRequest,
    response: Response,
    db:Annotated[AsyncSession , Depends(get_db)],
    auth_service: Annotated[AuthService , Depends(get_auth_service)],
):

    user, access_token, refresh_token = (
        await auth_service.login_user(
            login_request,
            db,
        )
    )

    set_auth_cookies(
        response,
        access_token,
        refresh_token,
    )

    return UserResponse(
        user_id=user.id,
        username=user.username,
        email=user.email,
    )




@router.post(
    "/refresh",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(rate_limit("auth:refresh", AUTH_REFRESH))],
)
async def refresh(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    auth_service: Annotated[AuthService, Depends(get_auth_service)],
    refresh_token: Annotated[str | None, Cookie()] = None,
):

    if not refresh_token:

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token not provided",
        )

    user, access_token = (
        await auth_service.refresh_access_token(
            refresh_token,
            db,
        )
    )

    set_access_cookie(response, access_token)

    return UserResponse(
        user_id=user.id,
        username=user.username,
        email=user.email,
    )




@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def logout(
    response: Response,
):

    response.delete_cookie(
        key="access_token",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
    )

    response.delete_cookie(
        key="refresh_token",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
    )





@router.get(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
)
async def get_current_user(
    current_user: Annotated[User, Depends(get_user)],
):

    return UserResponse(
        user_id=current_user.id,
        username=current_user.username,
        email=current_user.email,
    )

"""Reset password route"""
# @router.post(
#     "/reset-password"
# )
# async def reset_password(
#     req:ResetPassword,
#     db: Annotated[AsyncSession , Depends(get_db)],
# ):
#     pass
