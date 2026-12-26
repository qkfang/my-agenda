FROM python:3.13-slim
WORKDIR /app
COPY . user_agent/
WORKDIR /app/user_agent
RUN pip install --no-cache-dir -r requirements.txt
# Bake the Copilot CLI runtime into the image (outside HOME, which differs at runtime) so the container does not download it at start.
ENV COPILOT_CLI_EXTRACT_DIR=/opt/copilot-cli
RUN python -m copilot download-runtime
ENV COPILOT_SKIP_CLI_DOWNLOAD=1
ENV PYTHONNOUSERSITE=1
EXPOSE 8088
CMD ["python", "main.py"]
