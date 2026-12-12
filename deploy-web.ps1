param(
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$repositoryRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$branchName = "web-chat-deploy-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
$temporaryRoot = Join-Path $env:TEMP $branchName
$exportWorktree = Join-Path $temporaryRoot "export"
$sourceWorktree = Join-Path $temporaryRoot "source"
$branchCreated = $false
$exportWorktreeAdded = $false
$sourceWorktreeAdded = $false
# Envia direto pela URL: assim o deploy não depende de um remote configurado em cada clone.
$deployRepository = "https://github.com/lucxslv/Web-Charlie.git"

Push-Location $repositoryRoot
try {
    Write-Host "=== Charlie Web Deploy ===" -ForegroundColor Cyan
    Write-Host "Conferindo acesso a $deployRepository..." -ForegroundColor Yellow
    git ls-remote --heads $deployRepository main | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Sem acesso a $deployRepository. Confira o login do git no GitHub."
    }

    Write-Host "Preparando uma exportação autônoma do Web Chat..." -ForegroundColor Yellow

    git subtree split --prefix=web-chat -b $branchName
    if ($LASTEXITCODE -ne 0) {
        throw "Não foi possível gerar o subtree de web-chat."
    }
    $branchCreated = $true

    New-Item -ItemType Directory -Path $temporaryRoot -Force | Out-Null
    git worktree add --detach $exportWorktree $branchName
    if ($LASTEXITCODE -ne 0) {
        throw "Não foi possível criar a worktree temporária de exportação."
    }
    $exportWorktreeAdded = $true

    git worktree add --detach $sourceWorktree HEAD
    if ($LASTEXITCODE -ne 0) {
        throw "Não foi possível carregar os arquivos compartilhados do commit atual."
    }
    $sourceWorktreeAdded = $true

    $sharedSource = Join-Path $sourceWorktree "shared\src\rich-content"
    $sharedDestination = Join-Path $exportWorktree "shared\src\rich-content"
    if (-not (Test-Path -LiteralPath $sharedSource)) {
        throw "O renderer compartilhado não foi encontrado em shared\src\rich-content."
    }

    New-Item -ItemType Directory -Path $sharedDestination -Force | Out-Null
    Copy-Item -Path (Join-Path $sharedSource "*") -Destination $sharedDestination -Recurse -Force

    $rendererAdapter = Join-Path $exportWorktree "src\components\chat\MarkdownRenderer.tsx"
    $rendererSource = [System.IO.File]::ReadAllText($rendererAdapter)
    $repositoryImport = "../../../../shared/src/rich-content/RichContentRenderer"
    $standaloneImport = "../../../shared/src/rich-content/RichContentRenderer"
    if (-not $rendererSource.Contains($repositoryImport)) {
        throw "O import do renderer mudou; revise a etapa de empacotamento antes do deploy."
    }
    $utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText(
        $rendererAdapter,
        $rendererSource.Replace($repositoryImport, $standaloneImport),
        $utf8WithoutBom
    )

    Write-Host "Validando a exportação com instalação limpa e build..." -ForegroundColor Yellow
    npm --prefix $exportWorktree ci
    if ($LASTEXITCODE -ne 0) {
        throw "A instalação limpa da exportação falhou."
    }

    npm --prefix $exportWorktree run build
    if ($LASTEXITCODE -ne 0) {
        throw "O build da exportação falhou."
    }

    git -C $exportWorktree add -- src\components\chat\MarkdownRenderer.tsx shared
    if ($LASTEXITCODE -ne 0) {
        throw "Não foi possível preparar os arquivos compartilhados para a exportação."
    }

    git -C $exportWorktree commit -m "build(web-chat): package shared rich renderer"
    if ($LASTEXITCODE -ne 0) {
        throw "Não foi possível criar o commit temporário da exportação."
    }

    git -C $exportWorktree branch --force $branchName HEAD
    if ($LASTEXITCODE -ne 0) {
        throw "Não foi possível atualizar a referência temporária da exportação."
    }

    if ($DryRun) {
        Write-Host "DRY RUN concluído: instalação, build e empacotamento passaram; nenhum push foi feito." -ForegroundColor Green
    }
    else {
        Write-Host "Enviando para $deployRepository (main)..." -ForegroundColor Yellow
        $refspec = "$($branchName):main"
        git push $deployRepository $refspec --force
        if ($LASTEXITCODE -ne 0) {
            throw "Erro ao enviar a exportação para o repositório web-charlie."
        }

        Write-Host "SUCESSO: Deploy do Web Charlie disparado na Vercel!" -ForegroundColor Green
        Write-Host "Acompanhe em: https://www.iamcharlie.cv" -ForegroundColor Cyan
    }
}
catch {
    Write-Host "Deploy abortado: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
finally {
    if ($exportWorktreeAdded) {
        git worktree remove --force $exportWorktree | Out-Null
    }
    if ($sourceWorktreeAdded) {
        git worktree remove --force $sourceWorktree | Out-Null
    }
    if ($branchCreated) {
        git branch -D $branchName | Out-Null
    }
    if (Test-Path -LiteralPath $temporaryRoot) {
        Remove-Item -LiteralPath $temporaryRoot -Recurse -Force
    }
    Pop-Location
}
