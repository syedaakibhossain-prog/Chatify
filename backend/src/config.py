import re
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_LOCAL_ORIGIN_REGEX = re.compile(
    r"^(http|https)://(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$|^exp://.*$"
)

BASE_DIR = Path(__file__).resolve().parent

class Settings(BaseSettings):
    """
    Application settings.

    Local dev: values come from defaults + .env
    Production: all critical values must come from environment variables.
    """

    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )

    # ─── Environment ─────────────────────────────────────
    ENVIRONMENT: Literal["development", "staging", "production"] = "development"
    DEBUG: bool = False

    # ─── CORS ────────────────────────────────────────────
    # Comma-separated string in env: "http://localhost:5173,https://chatify.app"
    ALLOWED_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    @property
    def allowed_origins_list(self) -> list[str]:
        """
        Parses the comma-separated ALLOWED_ORIGINS string into a Python list.

        Parameters:
          None (reads self.ALLOWED_ORIGINS)

        Returns:
          list[str]: A list of cleaned origin URLs allowed for CORS,
                     e.g. ["http://localhost:5173", "https://chatify.app"].
        """
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]

    # ─── Database ────────────────────────────────────────
    DATABASE_URL: str

    # ─── Auth ────────────────────────────────────────────
    JWT_ACCESS_SECRET_KEY: str
    JWT_REFRESH_SECRET_KEY: str
    ENCRYPTION_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 30   # 30 days


    # ─── Redis ───────────────────────────────────────────
    REDIS_URL: str = "redis://localhost:6379/0"
    rate_limit_enabled: bool = Field(
        default=True,
        validation_alias=AliasChoices("rate_limit_enabled", "RATE_LIMIT_ENABLED"),
    )
    trusted_proxy: bool = Field(
        default=False,
        validation_alias=AliasChoices("trusted_proxy", "TRUSTED_PROXY"),
    )               # True behind nginx/cloudflare

    # ─── Realtime ────────────────────────────────────────
    SECONDS_TO_SEND_USER_STATUS: int = 60

    # ─── Cookies ─────────────────────────────────────────
    COOKIE_SECURE: bool | None = None
    COOKIE_SAMESITE: Literal["lax", "strict", "none"] | None = None

    @property
    def cookie_secure(self) -> bool:
        if self.COOKIE_SECURE is not None:
            return self.COOKIE_SECURE
        return self.ENVIRONMENT == "production"

    @property
    def cookie_samesite(self) -> Literal["lax", "strict", "none"]:
        if self.COOKIE_SAMESITE is not None:
            return self.COOKIE_SAMESITE
        return "none" if self.ENVIRONMENT == "production" else "lax"

    def is_origin_allowed(self, origin: str | None) -> bool:
        if not origin:
            return False
        return origin in self.allowed_origins_list or bool(
            _LOCAL_ORIGIN_REGEX.match(origin)
        )

    # ─── Validators ──────────────────────────────────────
    @field_validator("JWT_ACCESS_SECRET_KEY", "JWT_REFRESH_SECRET_KEY")
    @classmethod
    def secrets_must_differ(cls, v: str) -> str:
        """
        Pydantic field validator that enforces minimum security for JWT secrets.

        Rejects secrets shorter than 32 characters unless they start with the
        'dev-' prefix (which indicates a safe development default).
        """
        if len(v) < 32 and not v.startswith("dev-"):
            raise ValueError("JWT secret must be at least 32 characters")
        return v


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """
    Creates and returns the singleton application Settings instance.

    Cached with lru_cache(maxsize=1) so the .env file is only parsed once
    per process. In production, also validates that dev-placeholder secrets
    are NOT in use and that DEBUG mode is disabled.

    Parameters:
      None

    Returns:
      Settings: The fully validated application settings object.

    Raises:
      RuntimeError: If running in production with insecure default secrets or DEBUG=True.
    """
    settings = Settings()

    if settings.ENVIRONMENT == "production":
        if settings.JWT_ACCESS_SECRET_KEY.startswith("dev-"):
            raise RuntimeError(
                "JWT_ACCESS_SECRET_KEY must be set in production"
            )
        if settings.JWT_REFRESH_SECRET_KEY.startswith("dev-"):
            raise RuntimeError(
                "JWT_REFRESH_SECRET_KEY must be set in production"
            )
        if settings.JWT_ACCESS_SECRET_KEY == settings.JWT_REFRESH_SECRET_KEY:
            raise RuntimeError(
                "JWT_ACCESS_SECRET_KEY and JWT_REFRESH_SECRET_KEY must differ in production"
            )
        if settings.DEBUG:
            raise RuntimeError("DEBUG must be False in production")

    return settings


settings = get_settings()
