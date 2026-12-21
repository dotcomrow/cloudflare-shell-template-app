FROM eclipse-temurin:17-jdk-jammy@sha256:163b4478e9f04b27dfa6e0c598fe27727b7bf79b75acd2638cff9d264c258735

ENV ANDROID_HOME=/opt/android-sdk
ENV PATH="${ANDROID_HOME}/cmdline-tools/latest/bin:${PATH}"

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl unzip \
    && rm -rf /var/lib/apt/lists/*

RUN set -eu; \
    curl --fail --silent --show-error --location --retry 3 \
      https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip \
      -o /tmp/android-tools.zip; \
    echo '4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583  /tmp/android-tools.zip' | sha256sum -c -; \
    mkdir -p "${ANDROID_HOME}/cmdline-tools"; \
    unzip -q /tmp/android-tools.zip -d /tmp/android-tools; \
    mv /tmp/android-tools/cmdline-tools "${ANDROID_HOME}/cmdline-tools/latest"; \
    rm -rf /tmp/android-tools /tmp/android-tools.zip; \
    yes | sdkmanager --licenses >/dev/null; \
    sdkmanager 'platform-tools' 'platforms;android-36' 'build-tools;35.0.0'

ENTRYPOINT []
