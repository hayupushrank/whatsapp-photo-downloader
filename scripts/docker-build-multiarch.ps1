<#
.SYNOPSIS
    Build a multi-arch (linux/amd64 + linux/arm64) Docker image for WA Drive Batcher.
.EXAMPLE
    .\scripts\docker-build-multiarch.ps1 -ImageTag "ghcr.io/hayupushrank/whatsapp-photo-downloader:latest"
.EXAMPLE
    .\scripts\docker-build-multiarch.ps1 -ImageTag "ghcr.io/hayupushrank/whatsapp-photo-downloader:0.1.0-beta.1" -Push
#>
param(
    [string]$ImageTag = "ghcr.io/hayupushrank/whatsapp-photo-downloader:latest",
    [switch]$Push
)

$ErrorActionPreference = "Stop"
$BuilderName = "wa-foto-multiarch"

docker buildx inspect $BuilderName *> $null
if ($LASTEXITCODE -ne 0) {
    docker buildx create --name $BuilderName --driver docker-container --use
} else {
    docker buildx use $BuilderName
}

docker buildx inspect --bootstrap *> $null

if ($Push) {
    Write-Host "Building & pushing multi-arch image: $ImageTag (linux/amd64, linux/arm64)..."
    docker buildx build `
        --platform linux/amd64,linux/arm64 `
        -t $ImageTag `
        --push `
        .
} else {
    Write-Host "Building local image: $ImageTag (add -Push with a registry tag to publish amd64 + arm64)..."
    docker buildx build `
        -t $ImageTag `
        --load `
        .
}
