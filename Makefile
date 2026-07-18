.PHONY: dev typecheck lint build test docker

dev:
	pnpm dev

typecheck:
	pnpm typecheck

lint:
	pnpm lint

build:
	pnpm build

test:
	pnpm test

docker:
	docker compose build
