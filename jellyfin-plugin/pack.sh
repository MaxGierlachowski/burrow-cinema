#!/bin/bash
# Builds the plugin for every supported Jellyfin version and writes the zips with the repository manifest.
# Usage: pack.sh <output folder> <public address of that folder>
set -euo pipefail
mkdir -p "$1"
out=$(cd "$1" && pwd)
url=$2
cd "$(dirname "$0")"

dotnet build src -c Release --nologo -v quiet
time=$(git log -1 --format=%cI -- src)

versions='[]'
# Newest first, like Jellyfin's own repository.
for target in net10.0:12.0.0.0 net9.0:10.11.0.0; do
  dll=src/bin/Release/${target%%:*}/Jellyfin.Plugin.BurrowCinema.dll
  version=$(dotnet msbuild src -getProperty:Version -p:TargetFramework="${target%%:*}")
  zip=burrow-cinema_$version.zip
  touch -d 2026-01-01T00:00:00Z "$dll" # the same plugin gives the same zip and checksum
  rm -f "$out/$zip"
  TZ=UTC zip -qjX "$out/$zip" "$dll"
  versions=$(jq --arg version "$version" --arg abi "${target##*:}" --arg url "$url/$zip" --arg sum "$(md5sum "$out/$zip" | cut -d' ' -f1)" \
    --arg time "${time:-$(date -Iseconds)}" \
    '. + [{version: $version, targetAbi: $abi, sourceUrl: $url, checksum: $sum, timestamp: $time, changelog: ""}]' <<<"$versions")
done

cp logo.png "$out"
jq -n --argjson versions "$versions" --arg image "$url/logo.png" '[{
  guid: "b9f0c0c5-3a5e-4a53-9d0b-5e6c1a7f2d84",
  name: "Burrow Cinema",
  owner: "MaxGierlachowski",
  category: "General",
  imageUrl: $image,
  overview: "Radarr, Sonarr, TMDB, draws and shared folders for Burrow Cinema",
  description: "An administrator enters Radarr, Sonarr and TMDB once. Every user of this Jellyfin server can then discover and request titles in Burrow Cinema; the keys stay on the server. The plugin also keeps draws, shared folders and swipe answers, and connects Claude.",
  versions: $versions
}]' > "$out/manifest.json"
