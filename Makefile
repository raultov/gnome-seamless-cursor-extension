UUID := $(shell sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' src/metadata.json)
SRC := src
DIST := dist
ZIP := $(DIST)/$(UUID).shell-extension.zip
INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
PACK_FILES := metadata.json extension.js prefs.js seams.js $(notdir $(wildcard $(SRC)/schemas/*.gschema.xml))

.PHONY: all schemas test integration integration-docker check install uninstall pack version clean

all: schemas

schemas:
	glib-compile-schemas --strict $(SRC)/schemas

test:
	node --test "tests/unit/*.test.js"

integration:
	tests/integration/run.sh

# Same as CI: runs the integration tests in a throwaway Ubuntu 26.04 container.
integration-docker:
	docker run --rm -v "$(CURDIR):/src:ro" ubuntu:26.04 bash -c \
		'cp -r /src /work && cd /work && rm -rf .git dist && \
		tests/integration/install-deps.sh && tests/integration/run-in-container.sh'

check: test
	node --check $(SRC)/extension.js
	node --check $(SRC)/prefs.js
	node --check $(SRC)/seams.js
	node --check tests/integration/harness/extension.js
	glib-compile-schemas --strict --dry-run $(SRC)/schemas

# Development install: symlinks the source tree into the user's extensions.
install: schemas
	mkdir -p "$(dir $(INSTALL_DIR))"
	@if [ -e "$(INSTALL_DIR)" ] && [ ! -L "$(INSTALL_DIR)" ]; then \
		echo "$(INSTALL_DIR) exists and is not a symlink; remove it first" >&2; exit 1; \
	fi
	ln -sfn "$(abspath $(SRC))" "$(INSTALL_DIR)"
	@echo "Installed. Log out and back in, then run: gnome-extensions enable $(UUID)"

uninstall:
	@if [ -L "$(INSTALL_DIR)" ]; then \
		rm "$(INSTALL_DIR)"; \
	else \
		echo "$(INSTALL_DIR) is not a symlink created by 'make install'; leaving it alone" >&2; \
	fi

# Builds the zip that extensions.gnome.org and `gnome-extensions install`
# accept. Schemas are shipped as XML; GNOME Shell compiles them on install.
pack:
	mkdir -p $(DIST)
	rm -f $(ZIP)
	cd $(SRC) && zip -q -X ../$(ZIP) $(filter-out %.gschema.xml,$(PACK_FILES)) \
		$(addprefix schemas/,$(filter %.gschema.xml,$(PACK_FILES)))
	@echo "Built $(ZIP)"

# Usage: make version VERSION=0.2.0
version:
	node scripts/set-version.mjs $(VERSION)

clean:
	rm -rf $(DIST) $(SRC)/schemas/gschemas.compiled
