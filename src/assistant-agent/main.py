"""Assistant agent entry point, hosted on Microsoft Foundry with the Responses protocol.

Required environment variables:
    COPILOT_GITHUB_TOKEN:  GitHub token with Copilot access
    FUNCTION_URL:          Function App that reads the saved data and queues the proposed changes
    DATA_KEY:              Key of its mailData function, which can only read
    PROPOSALS_KEY:         Key of its mailProposals function, which cannot approve them
    MESSAGE_KEY:           Key of its mailMessages function, which only messages your own Telegram

Optional environment variables:
    GITHUB_COPILOT_MODEL:     Copilot model, for example "gpt-5.6-sol"
    COPILOT_TIMEOUT_SECONDS:  Time limit for one reply, 600 by default
"""

import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(dotenv_path=Path(__file__).with_name(".env"))

os.environ.setdefault("AZURE_AI_AGENTSERVER_DISABLE_EXPERIMENTAL_WARNING", "true")
# The host traces to Application Insights and by default records message text, which here includes email.
os.environ.setdefault("OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT", "false")

from agent_framework_foundry_hosting import ResponsesHostServer

from agent import agent


def main():
    ResponsesHostServer(agent).run()


if __name__ == "__main__":
    main()
