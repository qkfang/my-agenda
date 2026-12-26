"""Spam agent entry point, hosted on Microsoft Foundry with the Responses protocol.

Required environment variables:
    COPILOT_GITHUB_TOKEN:  GitHub token with Copilot access
    COSMOS_ENDPOINT:       Cosmos DB account that holds the pulled spam
    FUNCTION_URL:          Function App that saves the labels
    SPAM_KEY:              Key of its mailSpamLabels function, which can only label spam

Optional environment variables:
    GITHUB_COPILOT_MODEL:     Copilot model, for example "gpt-5.6-sol"
    COPILOT_TIMEOUT_SECONDS:  Time limit for one reply, 1800 by default
    COSMOS_DATABASE, COSMOS_SPAM_CONTAINER
"""

import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(dotenv_path=Path(__file__).with_name(".env"))

os.environ.setdefault("AZURE_AI_AGENTSERVER_DISABLE_EXPERIMENTAL_WARNING", "true")
# The host traces to Application Insights and by default records message text, which here includes email.
os.environ.setdefault("OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT", "false")

from agent_framework_foundry_hosting import ResponsesHostServer

from agent import build_agent


def main():
    ResponsesHostServer(build_agent()).run()


if __name__ == "__main__":
    main()
