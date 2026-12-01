$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$xlsxPath = Join-Path $PSScriptRoot "1 ธันวาคม 69.xlsx"
if (-not (Test-Path $xlsxPath)) {
    throw "File not found: $xlsxPath"
}

function Convert-ThaiDigitsToArabic([string]$str) {
    if (-not $str) { return "" }
    $thai = @('๐','๑','๒','๓','๔','๕','๖','๗','๘','๙')
    $arab = @('0','1','2','3','4','5','6','7','8','9')
    $out = $str
    for ($i = 0; $i -lt 10; $i++) {
        $out = $out.Replace($thai[$i], $arab[$i])
    }
    return $out
}

function Read-XmlEntry($zip, $path) {
    $entry = $zip.GetEntry($path)
    if (-not $entry) { return $null }
    $sr = New-Object System.IO.StreamReader($entry.Open(), [System.Text.Encoding]::UTF8)
    $txt = $sr.ReadToEnd()
    $sr.Close()
    return [xml]$txt
}

$xlsxStream = [System.IO.File]::Open($xlsxPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
$zip = New-Object System.IO.Compression.ZipArchive($xlsxStream, [System.IO.Compression.ZipArchiveMode]::Read)

# 1. Shared Strings
$ssXml = Read-XmlEntry $zip "xl/sharedStrings.xml"
$sharedStrings = @()
if ($ssXml) {
    $nsSS = New-Object System.Xml.XmlNamespaceManager($ssXml.NameTable)
    $nsSS.AddNamespace("x", "http://schemas.openxmlformats.org/spreadsheetml/2006/main")
    foreach ($si in $ssXml.SelectNodes("//x:si", $nsSS)) {
        $sharedStrings += (($si.SelectNodes(".//x:t", $nsSS) | ForEach-Object { $_.'#text' }) -join "")
    }
}

# 2. RichData Image Mapping (vm 1-based -> rvb -> rv -> rel -> media path)
$vmToMedia = @{}
$metaXml = Read-XmlEntry $zip "xl/metadata.xml"
$rvDataXml = Read-XmlEntry $zip "xl/richData/rdrichvalue.xml"
$rvRelXml = Read-XmlEntry $zip "xl/richData/richValueRel.xml"
$rvRelsXml = Read-XmlEntry $zip "xl/richData/_rels/richValueRel.xml.rels"

if ($metaXml -and $rvDataXml -and $rvRelXml -and $rvRelsXml) {
    $nsMeta = New-Object System.Xml.XmlNamespaceManager($metaXml.NameTable)
    $nsMeta.AddNamespace("x", "http://schemas.openxmlformats.org/spreadsheetml/2006/main")
    $nsMeta.AddNamespace("xlrd", "http://schemas.microsoft.com/office/spreadsheetml/2017/richdata")

    $rvbList = @()
    foreach ($rvb in $metaXml.SelectNodes("//x:futureMetadata[@name='XLRICHVALUE']/x:bk//xlrd:rvb", $nsMeta)) {
        $rvbList += [int]$rvb.GetAttribute("i")
    }

    $nsRv = New-Object System.Xml.XmlNamespaceManager($rvDataXml.NameTable)
    $nsRv.AddNamespace("rd", "http://schemas.microsoft.com/office/spreadsheetml/2017/richdata")
    $rvRelIndices = @()
    foreach ($rv in $rvDataXml.SelectNodes("//rd:rv", $nsRv)) {
        $firstV = $rv.SelectSingleNode("rd:v", $nsRv)
        $rvRelIndices += [int]$firstV.'#text'
    }

    $nsRel = New-Object System.Xml.XmlNamespaceManager($rvRelXml.NameTable)
    $nsRel.AddNamespace("rvr", "http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel")
    $nsRel.AddNamespace("r", "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
    $rIdList = @()
    foreach ($rel in $rvRelXml.SelectNodes("//rvr:rel", $nsRel)) {
        $rIdList += $rel.GetAttribute("id", "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
    }

    $rIdToTarget = @{}
    foreach ($relationship in $rvRelsXml.Relationships.Relationship) {
        $target = $relationship.Target
        # ../media/image1.jpeg -> xl/media/image1.jpeg
        $cleanTarget = "xl/" + ($target -replace '^\.\./', '')
        $rIdToTarget[$relationship.Id] = $cleanTarget
    }

    $vmIdx = 0
    foreach ($bk in $metaXml.SelectNodes("//x:valueMetadata/x:bk", $nsMeta)) {
        $vmIdx++
        $rc = $bk.SelectSingleNode("x:rc[@t='2']", $nsMeta)
        if ($rc) {
            $fmIdx = [int]$rc.GetAttribute("v")
            if ($fmIdx -ge 0 -and $fmIdx -lt $rvbList.Count) {
                $rvIdx = $rvbList[$fmIdx]
                if ($rvIdx -ge 0 -and $rvIdx -lt $rvRelIndices.Count) {
                    $relIdx = $rvRelIndices[$rvIdx]
                    if ($relIdx -ge 0 -and $relIdx -lt $rIdList.Count) {
                        $rid = $rIdList[$relIdx]
                        if ($rIdToTarget.ContainsKey($rid)) {
                            $vmToMedia[[string]$vmIdx] = $rIdToTarget[$rid]
                        }
                    }
                }
            }
        }
    }
}

Write-Host "Mapped $($vmToMedia.Count) RichData image references."

# 3. Parse Sheet 1 (ทะเบียนสาขา)
$sXml = Read-XmlEntry $zip "xl/worksheets/sheet1.xml"
$nsS = New-Object System.Xml.XmlNamespaceManager($sXml.NameTable)
$nsS.AddNamespace("x", "http://schemas.openxmlformats.org/spreadsheetml/2006/main")
$rows = $sXml.SelectNodes("//x:sheetData/x:row", $nsS)
if (-not $rows -or $rows.Count -lt 2) {
    throw "No data rows found in sheet1.xml"
}

# Prepare assets/monks directory only after XML is successfully loaded
$monksImgDir = Join-Path $PSScriptRoot "assets\monks"
if (-not (Test-Path $monksImgDir)) {
    New-Item -ItemType Directory -Path $monksImgDir -Force | Out-Null
} else {
    Get-ChildItem -Path $monksImgDir -Filter "monk_row_*.jpg" | Remove-Item -Force
}

$formatted = @()
$extractedPhotos = 0
$idx = 0

for ($r = 1; $r -lt $rows.Count; $r++) {
    $row = $rows[$r]
    $map = @{}
    $vmCell = ""

    foreach ($c in $row.SelectNodes("x:c", $nsS)) {
        $ref = $c.GetAttribute("r")
        $col = $ref -replace '\d+', ''
        if (($col -eq "A" -or $col -eq "D") -and -not $vmCell) {
            $vmAttr = $c.GetAttribute("vm")
            if ($vmAttr) { $vmCell = $vmAttr }
        }
        $t = $c.GetAttribute("t")
        $val = ""
        if ($t -eq "s") {
            $sIdx = [int]$c.v
            if ($sIdx -ge 0 -and $sIdx -lt $sharedStrings.Count) { $val = $sharedStrings[$sIdx] }
        } elseif ($t -eq "inlineStr") {
            $val = ($c.SelectNodes(".//x:t", $nsS) | ForEach-Object { $_.'#text' }) -join ""
        } elseif ($c.v) {
            $val = $c.v
        }
        $map[$col] = ($val -replace '[\r\n]+', ' ').Trim()
    }

    # Skip completely empty trailing rows if any
    if (-not $map["E"] -and -not $map["J"] -and -not $map["K"]) { continue }

    $idx++
    $monkId = "MK" + $idx.ToString("D4")
    $photoRowNum = $idx + 1
    $photoRelPath = ""

    if ($vmCell -and $vmToMedia.ContainsKey($vmCell)) {
        $mediaEntryPath = $vmToMedia[$vmCell]
        $mediaEntry = $zip.GetEntry($mediaEntryPath)
        if ($mediaEntry) {
            $destFile = Join-Path $monksImgDir ("monk_row_${photoRowNum}.jpg")
            $inStream = $mediaEntry.Open()
            $outStream = [System.IO.File]::Create($destFile)
            $inStream.CopyTo($outStream)
            $outStream.Close()
            $inStream.Close()
            $photoRelPath = "assets/monks/monk_row_${photoRowNum}.jpg"
            $extractedPhotos++
        }
    }

    # Branch: Col E (keep สาขาที่ / นานาชาติที่ / สำรองที่ / สำรวจที่ / วัดบูรพาจารย์ / ไม่ใช่สาขา, convert Thai numerals -> Arabic)
    $rawBranch = if ($map["E"] -and $map["E"] -ne "#N/A") { $map["E"] } else { "" }
    $branch = (Convert-ThaiDigitsToArabic $rawBranch).Trim()

    # Temple: Col J
    $temple = if ($map["J"] -and $map["J"] -ne "#N/A") { $map["J"] } else { "" }

    # Monk Name: Col K
    $name = if ($map["K"] -and $map["K"] -ne "#N/A") { $map["K"] } else { "" }

    # District (Col R) & Province (Col S)
    $rawDist = if ($map["R"] -and $map["R"] -ne "#N/A" -and $map["R"] -ne "0") { $map["R"] } else { "" }
    if ($rawDist -and -not $rawDist.StartsWith("อ.") -and -not $rawDist.StartsWith("เขต")) {
        $district = "อ." + $rawDist
    } else {
        $district = $rawDist
    }

    $rawProv = if ($map["S"] -and $map["S"] -ne "#N/A" -and $map["S"] -ne "0") { $map["S"] } else { "" }
    if ($rawProv -and -not $rawProv.StartsWith("จ.") -and $rawProv -notlike "*กรุงเทพ*") {
        $province = "จ." + $rawProv
    } else {
        $province = $rawProv
    }

    # Vassa: Col P
    $pStr = if ($map["P"]) { $map["P"] } else { "0" }
    $rawVassa = Convert-ThaiDigitsToArabic $pStr
    $vassaDigits = $rawVassa -replace '\D', ''
    $vassaNum = if ($vassaDigits) { [int]$vassaDigits } else { 0 }

    # Phone: Col O
    $oStr = if ($map["O"]) { $map["O"] } else { "" }
    $rawPhone = Convert-ThaiDigitsToArabic $oStr
    if ($rawPhone -eq "-" -or $rawPhone -eq "#N/A" -or $rawPhone -eq "0") { $rawPhone = "" }

    # Hotel / Accommodation: Col T
    $rawHotel = if ($map["T"]) { $map["T"].Trim() } else { "" }
    if ($rawHotel -eq "#N/A" -or $rawHotel -eq "0" -or $rawHotel -eq "-") { $rawHotel = "" }

    # Souvenir Type: Col U
    $rawSouvenir = if ($map["U"]) { $map["U"].Trim() } else { "" }
    if ($rawSouvenir -eq "#N/A" -or $rawSouvenir -eq "0") { $rawSouvenir = "" }

    # Slip Right (Invited): Col Q ("Y" -> "มีสิทธิ์")
    $rawInvited = if ($map["Q"]) { $map["Q"].Trim() } else { "" }
    $slipRight = if ($rawInvited -eq "Y") { "มีสิทธิ์" } else { "" }
    $allowSlip = ($slipRight -eq "มีสิทธิ์")

    $obj = [ordered]@{
        id             = $monkId
        idCard         = ""
        photo          = $photoRelPath
        name           = $name
        branch         = $branch
        temple         = $temple
        district       = $district
        province       = $province
        vassa          = $vassaNum
        phone          = $rawPhone
        hotel          = $rawHotel
        souvenirType   = $rawSouvenir
        souvenirStatus = "ยังไม่ได้รับ"
        souvenirProxyBy = ""
        slipRight      = $slipRight
        allowSlip      = $allowSlip
        amount         = 0
        status         = "ยังไม่ลงทะเบียน"
        slipStatus     = "ยังไม่ได้รับ"
        registeredAt   = $null
    }
    $formatted += $obj
}

$zip.Dispose()
$xlsxStream.Close()
$xlsxStream.Dispose()

if ($formatted.Count -eq 0) {
    throw "Aborted: 0 monks parsed."
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$utf8Bom   = New-Object System.Text.UTF8Encoding($true)

# Write monks_data.js & monks_seed.json
$jsonText = $formatted | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot "monks_data.js"), ("window.INITIAL_MONKS_DATA = " + $jsonText + ";`r`n"), $utf8NoBom)
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot "monks_seed.json"), $jsonText, $utf8NoBom)

# Also generate ready-to-import CSV (UTF-8 BOM) matching Google Sheets A-Q columns (Col Q uses XLOOKUP)
$csvLines = New-Object System.Collections.Generic.List[string]
$csvLines.Add("รหัส,เลขบัตรประชาชน,ชื่อ / ฉายา,ลำดับสาขา,ชื่อวัด,อำเภอ,จังหวัด,พรรษา,เบอร์โทรศัพท์,ที่พัก / โรงแรม,สิทธิ์รับใบปวารณา,จำนวนปัจจัย,สถานะลงทะเบียน,เวลาที่ลงทะเบียน,ประเภทของชำร่วย,สถานะรับของชำร่วย,ผู้รับของชำร่วยแทน")
$rowIdxCsv = 1
foreach ($m in $formatted) {
    $rowIdxCsv++
    $xlookupFormula = "=IF(C${rowIdxCsv}=`"`",`"`",IFERROR(XLOOKUP(C${rowIdxCsv},'ลงทะเบียนพระนอกรายชื่อ'!`$K:`$K,'ลงทะเบียนพระนอกรายชื่อ'!`$C:`$C,`"`"),`"`"))"
    $cols = @(
        $m.id,
        $m.idCard,
        $m.name,
        $m.branch,
        $m.temple,
        $m.district,
        $m.province,
        [string]$m.vassa,
        $m.phone,
        $m.hotel,
        $m.slipRight,
        "",
        $m.status,
        "",
        $m.souvenirType,
        $m.souvenirStatus,
        $xlookupFormula
    ) | ForEach-Object { '"' + (([string]$_) -replace '"', '""') + '"' }
    $csvLines.Add(($cols -join ","))
}
[System.IO.File]::WriteAllLines((Join-Path $PSScriptRoot "ฐานข้อมูลพระสงฆ์ที่นิมนต์_1ธันวาคม69.csv"), $csvLines, $utf8Bom)

Write-Host "SUCCESS: Generated $($formatted.Count) monks and extracted $extractedPhotos photos into assets/monks/."
