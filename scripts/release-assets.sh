#!/usr/bin/env sh
# Writes the release's install files, pinned to the published image digest,
# and appends install and verification steps to the release notes.
#   scripts/release-assets.sh v1.1.0 sha256:abc… dist-release release-notes.md
set -eu

tag="$1"
digest="$2"
out="$3"
notes="$4"
image="${IMAGE:-ghcr.io/msafla/centurion}"
repo="${GITHUB_REPOSITORY:-msafla/centurion}"
version="${tag#v}"

echo "$digest" | grep -Eq '^sha256:[0-9a-f]{64}$' || { echo "invalid digest: $digest" >&2; exit 1; }

pinned="image: ${image}:${version}@${digest}"
mkdir -p "$out"
for source in compose.yaml deploy/compose.public.yaml; do
  target="$out/$(basename "$source")"
  sed "s|image: ghcr.io/msafla/centurion:\${CENTURION_VERSION:-latest}|${pinned}|" "$source" > "$target"
  grep -qF "$pinned" "$target" || { echo "no image line replaced in $source" >&2; exit 1; }
done
cp deploy/centurion.env.example "$out/centurion.env.example"

identity="https://github.com/${repo}/.github/workflows/release.yml@refs/tags/${tag}"
cat >> "$notes" <<NOTES

### Installation

\`\`\`sh
curl -fsSLO https://github.com/${repo}/releases/download/${tag}/compose.yaml
docker compose up -d   # http://127.0.0.1:4317
\`\`\`

Image : \`${image}:${version}@${digest}\` (linux/amd64, linux/arm64).

### Vérifier l'image

Avec cosign 3 ou plus récent (cosign 2 ne lit pas le format de signature).

\`\`\`sh
cosign verify ${image}@${digest} \\
  --certificate-identity ${identity} \\
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
gh attestation verify oci://${image}@${digest} --repo ${repo}
\`\`\`
NOTES
