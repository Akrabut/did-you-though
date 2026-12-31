# Upgrading Did You Though?

## From 0.4

Keep your existing profile. The plugin ID, marketplace name, settings, click counts, usage and preference files are unchanged.

1. Finish active turns. If you installed the optional macOS card, run `node desktop/full-width.mjs remove` from your current package first.
2. Run `codex plugin remove did-you-though@did-you-though-local` and `codex plugin marketplace remove did-you-though-local`. Keep the data directory.
3. Extract the [new release](https://github.com/Akrabut/did-you-though/releases/latest) into a stable directory, or update the Git checkout and rebuild. Follow the [installation instructions](README.md#install) to register it. Your previous model opt-in carries over. Skip setup if you are keeping the same provider.
4. Review the four hooks in a fresh session. On macOS, [install the new desktop card](desktop/README.md#install-or-remove) from the new package if you use Full Width. Relaunch through Full Width.

The new reviewer requests High effort for suggestions and confirmation. A previously generated warning can lack a task introduction. Starting a fresh chat from it uses the source title when available.

## From Second Look 0.3

The project is now **Did You Though?** The old GitHub links redirect, but Codex identifies a plugin by its marketplace and plugin IDs. Installing both versions would run two sets of hooks.

## 1. Retire the old hooks

Finish any turns using the old plugin. If you used a development build with the optional Full Width card, run `node desktop/full-width.mjs remove` from the **old** directory first. The public 0.3.0 build had text warnings only.

```sh
codex plugin remove second-look@second-look-local
codex plugin marketplace remove second-look-local
```

## 2. Decide whether to keep your settings

For a fresh start, skip this step. The new plugin starts with local checks only. Your old data stays on disk.

To keep your configuration, focus file, notes, counters and muted conversations, move the state directory **before starting the new plugin**. This carries over any previous permission to send excerpts to a reviewer. Check the provider and URL in your existing configuration first. The command below leaves both directories alone if the new one already exists.

```sh
home="${CODEX_HOME:-$HOME/.codex}"
if [ -d "$home/second-look" ] && [ ! -e "$home/did-you-though" ] && [ ! -L "$home/did-you-though" ]; then
    mv "$home/second-look" "$home/did-you-though"
fi
```

If both directories exist, keep them separate and review [the settings](INSPECTION.md#settings) before copying anything. To force local checks, set `DID_YOU_THOUGH_LOCAL_ONLY=1` in the environment that starts Codex. The old `SECOND_LOOK_LOCAL_ONLY` switch still suppresses model requests.

## 3. Prepare the new package

For a source checkout, you can update the Git remote in place.

```sh
git remote set-url origin https://github.com/Akrabut/did-you-though.git
git pull --ff-only
./build.sh
```

For a prebuilt release, extract it and open its directory. If you moved the state directory, you can run `./plugin/did-you-though import-usage` **before the first review**. It collects token counters from the retained thread records once and refuses to overwrite an existing total. Old records only kept the last model per chat, so historical estimates can be imprecise when models changed. Missing models and ambiguous long requests stay unpriced. Expired records cannot be recovered.

## 4. Register the new plugin

Follow the [installation steps](README.md#install), review the four hook commands and start a fresh session. The new chat command is `did-you-though status`. Check that the reported review mode is the one you want. If you kept your configuration, there is no need to run setup again.
