"""Flask Blueprint registration for FoodGuardian AI."""

from .ai import bp as ai_bp
from .auth import bp as auth_bp
from .data import bp as data_bp
from .multimodal import bp as multimodal_bp
from .pages import bp as pages_bp


def register_blueprints(app) -> None:
    for blueprint in (pages_bp, auth_bp, data_bp, ai_bp, multimodal_bp):
        app.register_blueprint(blueprint)


__all__ = ['register_blueprints']
