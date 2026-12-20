export HOME="$PWD/home" XDG_CONFIG_HOME="$PWD/home/.config"
export WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH="$PWD/logs" CI=1
node_modules/.bin/wrangler "$@" --local --config qa.toml --persist-to ./localdb
