from datetime import date
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    HttpUrl,
    StringConstraints,
    field_validator,
)

Text = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)
]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Page(Model):
    page: int = Field(1, ge=1, le=100000)
    limit: int = Field(24, ge=1, le=100)


class Jobs(Page):
    q: Text | None = None
    company_id: int | None = Field(None, gt=0)
    company: Text | None = None
    location: Text | None = None
    country: Text | None = None
    kind: Literal["internship", "full_time", "fresher", "graduate"] | None = None
    mode: Literal["remote", "hybrid", "onsite"] | None = None
    experience: Literal["student", "entry", "fresher", "mid", "unknown"] | None = None
    status: Literal["active", "closed", "all"] = "active"
    posted_since: date | None = None
    new_only: bool = False


class Company(Model):
    name: Text
    website: HttpUrl
    country: Text | None = None
    career_url: HttpUrl | None = None

    @field_validator("website", "career_url")
    @classmethod
    def https_address(cls, value):
        if value and (value.scheme != "https" or value.username or value.password):
            raise ValueError("Use a public HTTPS URL without credentials")
        return value


class Control(Model):
    company_id: int = Field(gt=0)
    interval_minutes: int | None = Field(None, ge=15, le=10080)


class Settings(Model):
    notifications_enabled: bool


class Source(Model):
    career_url: HttpUrl

    @field_validator("career_url")
    @classmethod
    def https_address(cls, value):
        return Company.https_address(value)
