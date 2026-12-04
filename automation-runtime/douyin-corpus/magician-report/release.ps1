[CmdletBinding()]
param(
    [string]$Intake,
    [string]$Message = 'chore(douyin): update magician judgment review [skip ci]'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$runtime = 'D:/Evan/Codes/.codex-automation-runtime/douyin-corpus'
$html = 'D:/Evan/html'
$node = 'C:/Users/Evan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
$python = 'C:/Users/Evan/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'
$ref = 'refs/heads/codex/douyin-corpus-sync'
$source = Join-Path $root 'research-library/douyin-source'
$output = "$html/douyin/magician-review"

function Assert-Exit([string]$Action) {
    if ($LASTEXITCODE -ne 0) { throw "$Action 失败，退出码 $LASTEXITCODE" }
}

if (-not (Test-Path -LiteralPath $Intake -PathType Leaf)) { throw '缺少本轮脱敏采集记录' }
$branch = git -C $root symbolic-ref HEAD
Assert-Exit '核对发布分支'
if ($branch -ne $ref) { throw '报告需从抖音语料的已约定分支发布' }
$parent = git -C $root rev-parse HEAD
Assert-Exit '读取发布基线'
$remoteHead = git -C $root ls-remote --exit-code origin $ref
Assert-Exit '核对远程发布基线'
if (($remoteHead -split '\s+')[0] -ne $parent) { throw '本地分支与远程有差异，先合并其他已发布修改' }

Push-Location $PSScriptRoot
try {
    & $python -X utf8 -m unittest discover -s . -p test_report.py
    Assert-Exit '验证判断报告'
    $reportArgs = @('report.py', '--account', "$html/douyin/accounts/ma-zong/account_data.json",
                    '--intake', $Intake, '--judgments', "$PSScriptRoot/sector-claims", '--output', $output,
                    '--portal', "$html/douyin/index.html")
    & $python -X utf8 @reportArgs
    Assert-Exit '生成判断报告'
} finally { Pop-Location }
& $node "$runtime/corpus.mjs" validate
Assert-Exit '验证抖音语料'
& $node "$runtime/snapshot_inputs.mjs" $root --source-only
Assert-Exit '生成发布快照'
git -C $root add -- research-library/douyin-source research-library/douyin-source-manifest.json automation-runtime/douyin-corpus/magician-report
Assert-Exit '暂存本次报告和语料'
$staged = @(git -C $root diff --cached --name-only)
Assert-Exit '检查暂存内容'
if ($staged | Where-Object {$_ -notmatch '^(research-library/douyin-source/|research-library/douyin-source-manifest[.]json$|automation-runtime/douyin-corpus/magician-report/)'}) {
    throw '暂存区有其他任务的修改'
}
git -C $root diff --cached --check
Assert-Exit '校验提交格式'
if ($staged.Count -gt 0) {
    $originalHooks = $env:SKIP_SIMPLE_GIT_HOOKS
    $env:SKIP_SIMPLE_GIT_HOOKS = '1'
    try { git -C $root commit -m $Message; Assert-Exit '提交已校验的抖音内容' }
    finally { $env:SKIP_SIMPLE_GIT_HOOKS = $originalHooks }
    git -C $root push origin "HEAD:$ref"
    Assert-Exit '推送抖音内容'
}
$revision = git -C $root rev-parse HEAD
$remoteRevision = git -C $root ls-remote --exit-code origin $ref
Assert-Exit '核对远程发版提交'
if (($remoteRevision -split '\s+')[0] -ne $revision) { throw '远程精确提交校验失败' }
& $node "$runtime/verify_source_snapshot.mjs" $root $revision
Assert-Exit '核验提交中的快照'

$previousScope = $env:RESEARCH_SOURCE_SCOPE
$previousRevision = $env:RESEARCH_PUBLISH_REVISION
$env:RESEARCH_SOURCE_SCOPE = 'douyin'
$env:RESEARCH_PUBLISH_REVISION = "focus-evan/ai-stock-web@$revision"
try {
    $publisher = Join-Path $root 'automation-runtime/research-publisher/publish.ps1'
    & $publisher -HtmlRoot $source -NodeExe $node -PythonExe $python
} finally {
    $env:RESEARCH_SOURCE_SCOPE = $previousScope
    $env:RESEARCH_PUBLISH_REVISION = $previousRevision
}

$url = 'http://121.196.147.222:3667/research-library/content/douyin/magician-review/'
$published = Invoke-RestMethod -Uri ($url+'report.json') -TimeoutSec 12
$built = Get-Content -Raw -LiteralPath "$output/report.json" -Encoding UTF8 | ConvertFrom-Json -Depth 50
if ($published.generated_at -ne $built.generated_at -or $published.method -ne 'board-direction-v1') { throw '主站尚未校验到本轮板块报告' }
@{ revision = $revision; branch = $ref; report = $url; generated_at = $built.generated_at } | ConvertTo-Json -Compress
