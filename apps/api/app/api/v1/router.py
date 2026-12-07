from fastapi import APIRouter

from app.api.v1.routes import agents, analytics, conversations, dashboard, executions, health, intelligence, knowledge, memory, tasks, workspaces, workflows

api_router = APIRouter()
api_router.include_router(health.router, tags=["health"])
api_router.include_router(workspaces.router)
api_router.include_router(conversations.router)
api_router.include_router(tasks.router)
api_router.include_router(executions.router)
api_router.include_router(intelligence.router)
api_router.include_router(memory.router)
api_router.include_router(knowledge.router)
api_router.include_router(dashboard.router)
api_router.include_router(agents.router)
api_router.include_router(workflows.router)
api_router.include_router(analytics.router)
