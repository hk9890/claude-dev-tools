FROM debian:trixie
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb x11-utils libgl1 libegl1 libgl1-mesa-dri libxkbcommon-x11-0 libxcursor1 \
      libxrandr2 libxi6 libfontconfig1 libdbus-1-3 fontconfig python3 \
      fonts-noto-color-emoji fonts-dejavu-core fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*
COPY fonts.conf /etc/fonts/conf.d/99-host-fonts.conf
COPY run.sh /run.sh
ENTRYPOINT ["sh", "/run.sh"]
