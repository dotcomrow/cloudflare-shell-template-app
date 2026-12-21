FROM scratch AS android-tools
ADD --checksum=sha256:4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583 \
    https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip /android-tools.zip

FROM eclipse-temurin:17-jdk-noble@sha256:e1023fefc4dc08fe5d48911edd23a43534c131cd06565857761a6485c59066c4

ENV ANDROID_HOME=/opt/android-sdk
ENV PATH="${ANDROID_HOME}/cmdline-tools/latest/bin:${PATH}"

RUN --mount=type=bind,from=android-tools,source=/android-tools.zip,target=/tmp/android-tools.zip \
    set -eu; \
    mkdir -p /tmp/android-tools "${ANDROID_HOME}/cmdline-tools"; \
    (cd /tmp/android-tools && jar --extract --file /tmp/android-tools.zip); \
    mv /tmp/android-tools/cmdline-tools "${ANDROID_HOME}/cmdline-tools/latest"; \
    chmod +x "${ANDROID_HOME}"/cmdline-tools/latest/bin/*; \
    rm -rf /tmp/android-tools; \
    yes | sdkmanager --licenses >/dev/null; \
    sdkmanager 'platform-tools' 'platforms;android-36' 'build-tools;35.0.0'

ENTRYPOINT []
