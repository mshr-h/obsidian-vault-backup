.PHONY: release clean

release:
	@node -e 'process.exit(/^\d+\.\d+\.\d+$$/.test(process.env.VERSION) ? 0 : 1)' || \
		{ echo "Usage: make release VERSION=x.y.z" >&2; exit 1; }
	@test "$$(git branch --show-current)" = master && test -z "$$(git status --porcelain)" || \
		{ echo "Run release from a clean master branch." >&2; exit 1; }
	@if git show-ref --verify --quiet "refs/tags/$$VERSION"; then \
		echo "Tag $$VERSION already exists." >&2; exit 1; \
	fi
	npm ci
	npm run check
	@if [ "$$VERSION" = "$$(node -p 'require("./package.json").version')" ]; then \
		git tag -a "$$VERSION" -m "$$VERSION"; \
	else \
		npm version "$$VERSION"; \
	fi
	git push --atomic origin refs/heads/master "refs/tags/$$VERSION"

clean:
	rm -f main.js
	rm -rf node_modules
