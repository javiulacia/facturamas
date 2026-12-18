# syntax=docker/dockerfile:1
FROM golang:1.26-alpine AS builder
WORKDIR /src
ENV GOTOOLCHAIN=local
COPY go.mod go.sum ./
RUN go mod download && go mod verify
COPY cmd/ ./cmd/
COPY internal/ ./internal/
RUN CGO_ENABLED=0 go build -mod=readonly -trimpath -tags timetzdata -ldflags="-s -w" -o /server ./cmd
RUN mkdir -p /storage/pdfs /storage/logos /scratch-tmp && chmod 700 /storage/* /scratch-tmp

FROM scratch
WORKDIR /root
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=builder /storage/ ./storage/
COPY --from=builder /scratch-tmp/ /tmp/
COPY --from=builder /server /server
ENV SERVER_HOST=0.0.0.0

EXPOSE 3000

ENTRYPOINT ["/server"]
