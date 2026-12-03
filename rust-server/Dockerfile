# Conventus lobby server. Build from the repository root (the UI folder is built into the binary):
#   docker build -t conventus-server -f rust-server/Dockerfile .
#   docker run -d -p 7460:7460/tcp -p 7461:7461/udp -v conventus-data:/data conventus-server
FROM rust:1-alpine AS build
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY ui ui
COPY rust-server rust-server
RUN cd rust-server && cargo build --release -p conventus-server && strip target/release/conventus-server

FROM alpine:3
RUN adduser -D -H -u 10001 conventus && mkdir /data && chown conventus /data
COPY --from=build /src/rust-server/target/release/conventus-server /usr/local/bin/conventus-server
USER conventus
ENV SC6_DATA=/data/accounts.json SC6_REPORTS=/data/reports
VOLUME /data
EXPOSE 7460/tcp 7461/udp
ENTRYPOINT ["conventus-server"]
