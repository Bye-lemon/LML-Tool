param([int]$Part=0)
$taskBase='D:/PlayGround/lml-tool/design-reviews/oil-20261011/v2'
$coverageData=Get-Content 'D:/PlayGround/lml-tool/design-reviews/oil-20261011/coverage.json' -Raw | ConvertFrom-Json
$pageIndex=0
foreach($page in $coverageData.pages){
 if(($pageIndex % 3) -eq $Part){
  node 'C:/Users/Administrator/.codex/skills/oil-ui/scripts/shoot.mjs' "$taskBase/index.html" --query "page=$($page.id)" --size desktop --out "$taskBase/qa/$($page.id)"
  if($LASTEXITCODE -ne 0){Write-Output "FAILED: $($page.id)"}
 }
 $pageIndex++
}
