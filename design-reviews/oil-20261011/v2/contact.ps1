Add-Type -AssemblyName System.Drawing
$taskBase='D:/PlayGround/lml-tool/design-reviews/oil-20261011/v2'
$taskPages=(Get-Content "$taskBase/../coverage.json" -Raw | ConvertFrom-Json).pages
$taskFont=[System.Drawing.Font]::new('Segoe UI',14)
for($batch=0;$batch -lt 6;$batch++){
 $taskSheet=[System.Drawing.Bitmap]::new(1440,660)
 $taskGraphics=[System.Drawing.Graphics]::FromImage($taskSheet)
 $taskGraphics.Clear([System.Drawing.Color]::White)
 for($slot=0;$slot -lt 6;$slot++){
  $index=$batch*6+$slot
  if($index -ge $taskPages.Count){break}
  $page=$taskPages[$index]
  $file="$taskBase/qa/$($page.id)/page.png"
  if(Test-Path -LiteralPath $file){
   $taskImage=[System.Drawing.Image]::FromFile($file)
   $x=($slot%3)*480
   $y=[math]::Floor($slot/3)*330
   $taskGraphics.DrawString($page.label,$taskFont,[System.Drawing.Brushes]::Black,$x+5,$y+3)
   $taskGraphics.DrawImage($taskImage,[System.Drawing.Rectangle]::new($x,$y+30,480,300))
   $taskImage.Dispose()
  }
 }
 $taskSheet.Save("$taskBase/qa/contact-$batch.png",[System.Drawing.Imaging.ImageFormat]::Png)
 $taskGraphics.Dispose()
 $taskSheet.Dispose()
}
$taskFont.Dispose()
