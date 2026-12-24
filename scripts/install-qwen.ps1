# IDIMEPS-Santé — installation validée du LLM local Qwen2.5-0.5B-Instruct.
# Vérifie taille + SHA-256 de chaque artefact avant copie dans ai/models/llm.
# Aucun réseau : tous les fichiers doivent déjà être dans ai/models/downloads.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'qwen-manifest.json') | ConvertFrom-Json
$downloadDir = Join-Path $root $manifest.downloadDir
$installDir = Join-Path $root $manifest.installDir

Write-Output "[IDM-QWEN] Vérification de $($manifest.expected.Count) artefact(s)..."
foreach ($item in $manifest.expected) {
  $src = Join-Path $downloadDir $item.downloadName
  if (-not (Test-Path -LiteralPath $src)) { throw "Fichier manquant : $src" }
  $actualSize = (Get-Item -LiteralPath $src).Length
  if ($actualSize -ne [int64]$item.size) {
    throw "Taille invalide pour $($item.downloadName) : $actualSize (attendu $($item.size))"
  }
  $actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $src).Hash.ToLowerInvariant()
  if ($actualHash -ne $item.sha256.ToLowerInvariant()) {
    throw "SHA-256 invalide pour $($item.downloadName) : $actualHash (attendu $($item.sha256))"
  }
  Write-Output ("[IDM-QWEN] OK  {0} ({1} octets)" -f $item.downloadName, $actualSize)
}

New-Item -ItemType Directory -Force -Path $installDir | Out-Null
foreach ($item in $manifest.expected) {
  $src = Join-Path $downloadDir $item.downloadName
  $dst = Join-Path $installDir $item.canonicalName
  Copy-Item -LiteralPath $src -Destination $dst -Force
  Write-Output ("[IDM-QWEN] Copié {0} -> ai/models/llm/{1}" -f $item.downloadName, $item.canonicalName)
}
Write-Output '[IDM-QWEN] Installation terminée. Redémarrer python ai/serve.py.'
