<?php
declare(strict_types=1);

function respond(mixed $body, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    exit;
}
function reject(string $message, int $status = 422, ?string $field = null): never {
    $body = ['error' => $message];
    if ($field !== null) $body['field'] = $field;
    respond($body, $status);
}
function readPrivateSettings(string $file): array {
    $docRoot = realpath(($_SERVER['DOCUMENT_ROOT'] ?? '') ?: __DIR__);
    $path = is_file($file) ? realpath($file) : false;
    if (!$docRoot || !$path || str_starts_with(strtolower($path), strtolower(rtrim($docRoot, '/\\').DIRECTORY_SEPARATOR))) return [];
    return json_decode(file_get_contents($path), true, 16, JSON_THROW_ON_ERROR);
}
function searchPersonnel(string $dsn, string $user, string $password): never {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') reject('ต้องส่งด้วย POST', 405);
    $query = $_POST['q'] ?? '';
    if (!is_string($query) || strlen($query) > 480 || !mb_check_encoding($query, 'UTF-8'))
        reject('คำค้นไม่ถูกต้อง');
    $query = trim($query);
    if (mb_strlen($query) < 3) respond([]);
    if (mb_strlen($query) > 120 || preg_match('/[\x00-\x1f\x7f]/u', $query)) reject('คำค้นไม่ถูกต้อง');

    try {
        $pdo = new PDO($dsn, $user, $password, [
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_TIMEOUT => 3,
        ]);
        $statement = $pdo->prepare("SELECT DISTINCT full_name
            FROM eform_personnel_names
            WHERE first_name LIKE ? ESCAPE '!' OR last_name LIKE ? ESCAPE '!' OR full_name LIKE ? ESCAPE '!'
            ORDER BY full_name LIMIT 8");
        $prefix = strtr($query, ['!'=>'!!', '%'=>'!%', '_'=>'!_']).'%';
        $statement->execute([$prefix, $prefix, $prefix]);
        respond($statement->fetchAll(PDO::FETCH_COLUMN));
    } catch (PDOException $e) {
        error_log('E-Form personnel lookup failed (SQLSTATE '.$e->getCode().')');
        reject('ค้นหารายชื่อไม่ได้ในขณะนี้', 503);
    }
}
function financeCredentials(array $settings): array {
    $hash = getenv('EFORM_FINANCE_PASSWORD_HASH') ?: ($settings['password_hash'] ?? '');
    $password = getenv('EFORM_FINANCE_PASSWORD') ?: '';
    if ($hash === '' && $password === '') reject('ยังไม่ได้ตั้งรหัสผ่านฝ่ายการเงินในเซิร์ฟเวอร์', 503);
    return [getenv('EFORM_FINANCE_USER') ?: 'finance', $hash, $password];
}
function financeSession(): void {
    ini_set('session.use_strict_mode', '1');
    session_name('EFORMFINANCE');
    session_set_cookie_params([
        'path'=>'/', 'httponly'=>true, 'samesite'=>'Strict',
        'secure'=>!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'
    ]);
    if (!session_start()) throw new RuntimeException('Cannot open finance session');
}
function financeAuth(string $action, array $settings): void {
    [$user,$hash,$password] = financeCredentials($settings);
    $stamp = hash('sha256', $user . ':' . ($hash ?: $password));
    financeSession();
    if ($action === 'login' || $action === 'logout') {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') reject('ต้องส่งด้วย POST',405);
        if (!hash_equals('finance', $_SERVER['HTTP_X_EFORM_REQUEST'] ?? '')) reject('คำขอไม่ถูกต้อง',403);
        if ($action === 'logout') {
            $_SESSION = [];
            session_destroy();
            respond(['ok'=>true]);
        }
        $givenUser = $_POST['username'] ?? '';
        $givenPassword = $_POST['password'] ?? '';
        if (!is_string($givenUser) || !is_string($givenPassword) || strlen($givenPassword) > 72 ||
            !hash_equals($user,$givenUser) ||
            !($hash !== '' ? password_verify($givenPassword,$hash) : hash_equals($password,$givenPassword))) {
            usleep(350000);
            reject('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',401);
        }
        session_regenerate_id(true);
        $_SESSION['finance_stamp'] = $stamp;
        $_SESSION['finance_until'] = time() + 3600;
        respond(['ok'=>true]);
    }
    $valid = ($_SESSION['finance_until'] ?? 0) >= time() &&
        hash_equals($stamp, $_SESSION['finance_stamp'] ?? '');
    session_write_close();
    if (!$valid) reject('ต้องเข้าสู่ระบบฝ่ายการเงิน',401);
}
function demos(array $rules, DateTimeImmutable $today, array $settings): array {
    if (getenv('EFORM_ENABLE_DEMO') !== '1' && ($settings['demo'] ?? false) !== true) return [];
    $samples = [
        ['demo-travel','travel','ครูตัวอย่าง ก','เข้าร่วมอบรมพัฒนาการจัดการเรียนรู้','4,800.00','สี่พันแปดร้อยบาทถ้วน'],
        ['demo-activity','activity-event','ครูตัวอย่าง ข','จัดกิจกรรมส่งเสริมการอ่านของนักเรียน','12,500.00','หนึ่งหมื่นสองพันห้าร้อยบาทถ้วน'],
    ];
    $rows = [];
    foreach ($samples as $i => [$id,$kind,$name,$purpose,$amount,$words]) {
        $date = $today->modify('-'.$i.' days')->format('Y-m-d');
        $rows[$id] = [
            'id'=>$id, 'date'=>$date, 'submittedAt'=>$date.'T09:30:00+07:00', 'kind'=>$kind, 'policyVersion'=>2, 'demo'=>true,
            'data'=>['borrower_name'=>$name, 'borrower_position'=>'ครู', 'purpose'=>$purpose,
                'loan_amount'=>$amount, 'loan_amount_words'=>$words, 'estimate_grand_total'=>$amount,
                'estimate_total_words'=>$words, 'use_by_date'=>$today->modify('+10 days')->format('Y-m-d'),
                'detail_1'=>$purpose, 'detail_amount_1'=>$amount],
            'files'=>array_map(fn($label)=>['label'=>$label,'mime'=>'text/plain'],$rules[$kind]['files'])
        ];
    }
    return $rows;
}
function record(string $directory, array $samples): array {
    $id = $_GET['id'] ?? '';
    if (is_string($id) && isset($samples[$id])) return $samples[$id];
    if (!is_string($id) || !preg_match('/^[a-f0-9]{32}$/D', $id)) reject('ไม่พบคำขอ',404);
    $path = $directory . DIRECTORY_SEPARATOR . $id . DIRECTORY_SEPARATOR . 'record.json';
    if (!is_file($path)) reject('ไม่พบคำขอ',404);
    return json_decode(file_get_contents($path),true,512,JSON_THROW_ON_ERROR);
}

function storedRequests(string $storage): Generator {
    foreach (glob($storage.'/*/record.json') ?: [] as $path) {
        yield json_decode(file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
    }
}

function trackRequest(string $storage): never {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') reject('ต้องส่งด้วย POST', 405);
    $token = $_POST['token'] ?? '';
    $missing = 'ลิงก์ติดตามไม่ถูกต้องหรือไม่พบคำขอ';
    if (!is_string($token) || !preg_match('/^([a-f0-9]{32})\.([a-f0-9]{64})$/D', $token, $parts)) reject($missing, 404);
    [, $id, $secret] = $parts;
    $folder = $storage.'/'.$id;
    $hashFile = $folder.'/tracking.sha256';
    $recordFile = $folder.'/record.json';
    if (!is_file($hashFile) || !is_file($recordFile)) reject($missing, 404);
    $storedHash = file_get_contents($hashFile);
    if ($storedHash === false || !hash_equals($storedHash, hash('sha256', $secret))) reject($missing, 404);
    $row = json_decode(file_get_contents($recordFile), true, 512, JSON_THROW_ON_ERROR);
    $status = match ($row['loanStatus'] ?? null) {
        'changes_requested' => 'changes_requested', 'approved' => 'approved', 'released' => 'released', default => 'pending'
    };
    respond(['id'=>$id, 'status'=>$status]);
}

function readCorrection(string $storage): array {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') reject('ต้องส่งด้วย POST', 405);
    $missing = 'ลิงก์แก้ไขไม่ถูกต้อง หรือคำขอนี้ปิดรับการแก้ไขแล้ว';
    $token = $_POST['token'] ?? '';
    if (!is_string($token) || !preg_match('/^([a-f0-9]{32})\.([a-f0-9]{64})$/D', $token, $parts)) reject($missing, 404);
    [, $id, $secret] = $parts;
    $path = $storage.'/'.$id.'/record.json';
    if (!is_file($path)) reject($missing, 404);
    $row = json_decode(file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
    if (($row['loanStatus'] ?? '') !== 'changes_requested' || !hash_equals($row['correctionSecret'] ?? '', $secret))
        reject($missing, 404);
    return $row;
}

function correctionMinimum(array $row, DateTimeImmutable $today): DateTimeImmutable {
    $submitted = DateTimeImmutable::createFromFormat('!Y-m-d', $row['date'], $today->getTimezone());
    return ($submitted ?: $today)->modify('+7 days');
}

function proofPath(string $folder, array $file, int $index): string {
    $name = $file['storedName'] ?? '';
    return $folder.'/'.(preg_match('/^proof-[a-f0-9]{32}\.bin$/D', $name) ? $name : 'proof'.$index.'.bin');
}

function availableProofs(string $storage, array $row, array $labels): array {
    $available = [];
    foreach ($labels as $index => $label) {
        $file = $row['files'][$index] ?? null;
        if ($file && $file['label'] === $label && is_file(proofPath($storage.'/'.$row['id'], $file, $index))) {
            $available[$index] = $file;
        }
    }
    return $available;
}

function borrowerKey(string $name): string {
    $name = mb_strtolower(trim($name), 'UTF-8');
    $name = preg_replace('/^(?:mrs|miss|mr|ms)(?:\.\s*|[\p{Z}\s]+)/u', '', $name);
    $name = preg_replace('/[\p{Z}\p{Cf}\s]+/u', '', $name);
    return preg_replace('/^(?:นางสาว|น\.ส\.|นาย|นาง)/u', '', $name);
}

function hasApprovedLoan(string $storage, string $key): bool {
    foreach (storedRequests($storage) as $row) {
        if (($row['loanStatus'] ?? '') === 'approved' && borrowerKey($row['data']['borrower_name'] ?? '') === $key) return true;
    }
    return false;
}

function withLoanLock(string $storage, callable $operation): mixed {
    $docRoot = realpath(($_SERVER['DOCUMENT_ROOT'] ?? '') ?: __DIR__);
    $private = realpath($storage);
    if (!$docRoot || !$private || str_starts_with(strtolower($private.DIRECTORY_SEPARATOR), strtolower(rtrim($docRoot, '/\\').DIRECTORY_SEPARATOR)))
        throw new RuntimeException('Storage must be outside the document root');
    $lock = fopen($private.'/.loan-workflow.lock', 'c');
    if (!$lock) throw new RuntimeException('Cannot open loan workflow lock');
    try {
        if (!flock($lock, LOCK_EX)) throw new RuntimeException('Cannot acquire loan workflow lock');
        return $operation();
    } finally {
        fclose($lock);
    }
}

function writeRecord(string $folder, array $row): void {
    $pending = $folder.'/pending.json';
    try {
        if (file_put_contents($pending, json_encode($row, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)) === false ||
            !rename($pending, $folder.'/record.json')) throw new RuntimeException('Request commit failed');
    } finally {
        if (is_file($pending)) unlink($pending);
    }
}

function updateLoanStatus(string $storage, string $action, DateTimeZone $timezone): array {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') reject('ต้องส่งด้วย POST', 405);
    if (!hash_equals('finance', $_SERVER['HTTP_X_EFORM_REQUEST'] ?? '')) reject('คำขอไม่ถูกต้อง', 403);
    record($storage, []);
    return withLoanLock($storage, function () use ($storage, $action, $timezone): array {
        $row = record($storage, []);
        $status = $row['loanStatus'] ?? 'pending';
        $now = (new DateTimeImmutable('now', $timezone))->format(DATE_ATOM);
        if ($action === 'approve') {
            if ($status === 'approved') return $row;
            if ($status !== 'pending') reject('อนุมัติได้เฉพาะคำขอที่รออนุมัติ', 409);
            $key = borrowerKey($row['data']['borrower_name'] ?? '');
            if ($key === '') reject('คำขอนี้ไม่มีชื่อผู้ยืมที่ตรวจสอบได้', 409);
            if (hasApprovedLoan($storage, $key)) reject('ชื่อผู้ยืมนี้มีคำขอที่อนุมัติและยังไม่ได้ปิดยอด', 409);
            $row['loanStatus'] = 'approved';
            $row['approvedAt'] = $now;
        } elseif ($action === 'return') {
            if ($status !== 'pending') reject('ส่งกลับได้เฉพาะคำขอที่รออนุมัติ', 409);
            $rawNote = $_POST['note'] ?? '';
            $note = is_string($rawNote) ? trim($rawNote) : '';
            if ($note === '' || strlen($note) > 8000 || !mb_check_encoding($note, 'UTF-8') || mb_strlen($note, 'UTF-8') > 1000)
                reject('กรุณาระบุสิ่งที่ต้องแก้ไข ความยาวไม่เกิน 1,000 ตัวอักษร');
            $row['loanStatus'] = 'changes_requested';
            $row['correctionNote'] = $note;
            $row['correctionSecret'] = bin2hex(random_bytes(32));
            $row['returnedAt'] = $now;
        } else {
            if ($status === 'released') return $row;
            if ($status !== 'approved') reject('ต้องอนุมัติคำขอก่อนจึงจะปิดยอดได้', 409);
            $row['loanStatus'] = 'released';
            $row['releasedAt'] = $now;
        }
        writeRecord($storage.'/'.$row['id'], $row);
        return $row;
    });
}

function saveCorrection(string $storage, string $kind, array $data, array $uploads, string $key, DateTimeZone $timezone): array {
    return withLoanLock($storage, function () use ($storage, $kind, $data, $uploads, $key, $timezone): array {
        $row = readCorrection($storage);
        if (hasApprovedLoan($storage, $key)) reject('ยังยื่นคำขอด้วยชื่อนี้ไม่ได้ กรุณาติดต่อฝ่ายการเงิน', 409);
        $folder = $storage.'/'.$row['id'];
        $staged = [];
        try {
            $files = [];
            foreach ($uploads as $index => $upload) {
                if (isset($upload['temp'])) {
                    $upload['storedName'] = 'proof-'.bin2hex(random_bytes(16)).'.bin';
                    $path = proofPath($folder, $upload, $index);
                    if (!move_uploaded_file($upload['temp'], $path)) throw new RuntimeException('Revision proof move failed');
                    $staged[] = $path;
                    unset($upload['temp']);
                }
                $files[] = $upload;
            }
            $row['kind'] = $kind;
            $row['data'] = $data;
            $row['files'] = $files;
            $row['policyVersion'] = 2;
            $row['revisedAt'] = (new DateTimeImmutable('now', $timezone))->format(DATE_ATOM);
            $row['loanStatus'] = 'pending';
            unset($row['correctionSecret']);
            writeRecord($folder, $row);
            return $row;
        } catch (Throwable $e) {
            foreach ($staged as $path) unlink($path);
            throw $e;
        }
    });
}

function costInSatang(string $value): ?int {
    if (!preg_match('/^(?:\d{1,6}|\d{1,3},\d{3})(?:\.\d{1,2})?$/D',$value)) return null;
    [$whole,$fraction] = array_pad(explode('.',str_replace(',','',$value)),2,'');
    return (int)$whole*100 + (int)str_pad($fraction,2,'0');
}
function formatEstimate(int $value): string {
    $whole = number_format(intdiv($value,100),0,'.',',');
    return $value%100 ? $whole.'.'.str_pad((string)($value%100),2,'0',STR_PAD_LEFT) : $whole;
}
function thaiInteger(int $value, bool $hasPrefix=false): string {
    if ($value >= 1000000) {
        $remainder = $value%1000000;
        return thaiInteger(intdiv($value,1000000)).'ล้าน'.($remainder ? thaiInteger($remainder,true) : '');
    }
    $digits = ['ศูนย์','หนึ่ง','สอง','สาม','สี่','ห้า','หก','เจ็ด','แปด','เก้า'];
    $places = ['','สิบ','ร้อย','พัน','หมื่น','แสน'];
    $number = (string)$value;
    $text = '';
    for ($i=0,$length=strlen($number); $i<$length; $i++) {
        $digit = (int)$number[$i];
        $unit = $length-$i-1;
        if ($digit === 0) continue;
        $text .= match (true) {
            $unit === 0 && $digit === 1 && ($length > 1 || $hasPrefix) => 'เอ็ด',
            $unit === 1 && $digit === 1 => 'สิบ',
            $unit === 1 && $digit === 2 => 'ยี่สิบ',
            default => $digits[$digit].$places[$unit]
        };
    }
    return $text;
}
function thaiMoney(int $baht, int $fraction): string {
    return ($baht ? thaiInteger($baht).'บาท' : ($fraction ? '' : 'ศูนย์บาท')).
        ($fraction ? thaiInteger($fraction).'สตางค์' : 'ถ้วน');
}
function calculateEstimate(array $data, array $rows): array {
    $total = 0;
    $hasTotal = false;
    foreach ($rows as $row) {
        [$people,$rate,$days] = array_map(fn($key)=>$data[$row.'_'.$key],['people','rate','days']);
        $data[$row.'_total'] = '';
        if ($people === '' && $rate === '' && $days === '') continue;
        $cost = costInSatang($rate);
        if (!preg_match('/^\d{1,4}$/D',$people)) reject('กรุณาตรวจจำนวนคนในรายการประมาณการ', field: $row.'_people');
        if ($cost === null) reject('กรุณาตรวจจำนวนบาทต่อคนในรายการประมาณการ', field: $row.'_rate');
        if (!preg_match('/^\d{1,4}$/D',$days)) reject('กรุณาตรวจจำนวนวันในรายการประมาณการ', field: $row.'_days');
        $subtotal = (int)$people*$cost*(int)$days;
        $data[$row.'_total'] = formatEstimate($subtotal);
        $total += $subtotal;
        $hasTotal = true;
    }
    foreach (['venue_cost','transport_1_amount','transport_2_amount','other_1_amount','other_2_amount'] as $key) {
        if ($data[$key] === '') continue;
        $cost = costInSatang($data[$key]);
        if ($cost === null) reject('กรุณาตรวจรูปแบบจำนวนเงินในรายการประมาณการ', field: $key);
        $total += $cost;
        $hasTotal = true;
    }
    $data['estimate_grand_total'] = $hasTotal ? formatEstimate($total) : '';
    $data['estimate_total_words'] = $hasTotal ? thaiMoney(intdiv($total,100),$total%100) : '';
    return $data;
}

try {
    $storage = getenv('EFORM_STORAGE_DIR') ?: dirname(__DIR__) . DIRECTORY_SEPARATOR . 'eform-private';
    $action = $_GET['action'] ?? '';
    if ($action === 'track') trackRequest($storage);
    $today = new DateTimeImmutable('today', new DateTimeZone('Asia/Bangkok'));
    $earliest = $today->modify('+7 days');
    $minimum = $earliest->format('Y-m-d');
    $rules = json_decode(file_get_contents(__DIR__.'/assets/rules.json'), true, 512, JSON_THROW_ON_ERROR);
    $expenseGroups = json_decode(file_get_contents(__DIR__.'/assets/expense-groups.json'),true,512,JSON_THROW_ON_ERROR);
    if ($action === 'correction') {
        $row = readCorrection($storage);
        $labels = $rules[$row['kind']]['files'] ?? [];
        respond([
            'id'=>$row['id'], 'kind'=>$row['kind'], 'date'=>$row['date'], 'data'=>$row['data'],
            'note'=>$row['correctionNote'], 'minDate'=>correctionMinimum($row, $today)->format('Y-m-d'),
            'proofs'=>array_keys(availableProofs($storage, $row, $labels))
        ]);
    }
    if (in_array($action, ['config', 'personnel'], true)) {
        try {
            $hr = readPrivateSettings($storage.'/hr.local.json');
        } catch (JsonException | TypeError $e) {
            error_log('E-Form HR settings are invalid');
            $hr = [];
        }
        $hrDsn = getenv('EFORM_HR_DSN') ?: ($hr['dsn'] ?? '');
        $hrUser = getenv('EFORM_HR_USER') ?: ($hr['user'] ?? '');
        $hrPassword = getenv('EFORM_HR_PASSWORD');
        $hrPassword = $hrPassword !== false ? $hrPassword : ($hr['password'] ?? '');
        $hrPublicLookup = getenv('EFORM_HR_PUBLIC_LOOKUP');
        $personnelLookup = ($hrPublicLookup !== false ? $hrPublicLookup === '1' : ($hr['public_lookup'] ?? false) === true)
            && is_string($hrDsn) && str_starts_with($hrDsn, 'mysql:')
            && is_string($hrUser) && $hrUser !== '' && is_string($hrPassword);
        if ($action === 'personnel') {
            if (!$personnelLookup) reject('ยังไม่ได้เปิดการค้นหารายชื่อบุคลากร', 404);
            searchPersonnel($hrDsn, $hrUser, $hrPassword);
        }
        respond([
            'rules'=>$rules, 'expenseGroups'=>$expenseGroups, 'minDate'=>$minimum, 'today'=>$today->format('Y-m-d'),
            'financePrintedName'=>'นางสาวรัตนาวลี อุระทัย', 'personnelLookup'=>$personnelLookup
        ]);
    }
    $samples = [];
    if (in_array($action, ['login','logout','list','record','file','approve','release','return'], true)) {
        $settings = readPrivateSettings($storage.'/finance.local.json');
        financeAuth($action,$settings);
        $samples = demos($rules,$today,$settings);
    }
    if ($action === 'list') {
        $items = iterator_to_array(storedRequests($storage), false);
        foreach ($items as &$item) unset($item['correctionSecret'], $item['correctionNote']);
        unset($item);
        usort($items, fn($a,$b) => strcmp($b['submittedAt'],$a['submittedAt']));
        respond(array_merge($items,array_values($samples)));
    }
    if ($action === 'record') respond(record($storage,$samples));
    if (in_array($action, ['approve','release','return'], true)) respond(updateLoanStatus($storage, $action, $today->getTimezone()));
    if ($action === 'file') {
        $row = record($storage,$samples);
        $index = filter_var($_GET['index'] ?? '', FILTER_VALIDATE_INT);
        if ($index === false || !isset($row['files'][$index])) reject('ไม่พบหลักฐาน',404);
        $file = $row['files'][$index];
        if (isset($samples[$row['id']])) {
            header('Content-Type: text/plain; charset=utf-8');
            header('Content-Disposition: attachment; filename="example-proof-'.($index+1).'.txt"');
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store');
            echo "หลักฐานสาธิต (ข้อมูลสมมติ)\n".$file['label']."\n".$row['data']['purpose']."\n";
            exit;
        }
        $path = proofPath($storage.'/'.$row['id'], $file, $index);
        if (!is_file($path)) reject('ไม่พบหลักฐาน',404);
        $ext = ['application/pdf'=>'pdf','image/jpeg'=>'jpg','image/png'=>'png'][$file['mime']];
        header('Content-Type: '.$file['mime']);
        header('Content-Disposition: attachment; filename="proof-'.($index+1).'.'.$ext.'"');
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');
        readfile($path);
        exit;
    }
    if ($action !== 'submit' && $action !== 'revise') reject('ไม่พบปลายทาง',404);
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') reject('ต้องส่งด้วย POST',405);
    if (!$_POST && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) reject('คำขอมีขนาดใหญ่เกินกำหนด',413);
    $correction = $action === 'revise' ? readCorrection($storage) : null;
    if ($correction) {
        $earliest = correctionMinimum($correction, $today);
        $minimum = $earliest->format('Y-m-d');
    }
    $kind = $_POST['kind'] ?? '';
    if (!is_string($kind) || !isset($rules[$kind])) reject('กรุณาเลือกประเภทคำขอ', field: 'kind');
    try {
        $raw = $_POST['data'] ?? '';
        if (!is_string($raw) || strlen($raw) > 32768) reject('ข้อมูลแบบฟอร์มไม่ถูกต้อง');
        $input = json_decode($raw,true,16,JSON_THROW_ON_ERROR);
    } catch (JsonException) { reject('ข้อมูลแบบฟอร์มไม่ถูกต้อง'); }
    if (!is_array($input)) reject('ข้อมูลแบบฟอร์มไม่ถูกต้อง');
    $layout = json_decode(file_get_contents(__DIR__.'/assets/layout.json'),true,512,JSON_THROW_ON_ERROR);
    $estimateRows = [];
    foreach ($layout[1] as $field)
        if (str_ends_with($field['id'],'_people')) $estimateRows[] = substr($field['id'],0,-7);
    $calculated = array_merge([
        'estimate_grand_total','estimate_total_words','loan_amount_words','borrower_printed_name','receiver_printed_name','repayment_period',
        'finance_recommended_amount','finance_recommended_words','approved_amount',
        'approved_amount_words','received_amount','received_amount_words'
    ],array_map(fn($row)=>$row.'_total',$estimateRows));
    $disallowedKeys = [];
    foreach ($expenseGroups as $group) {
        if (!isset($rules[$kind]['expenses'][$group['number']]))
            array_push($disallowedKeys,...$group['keys']);
    }
    $data = [];
    foreach (array_merge(...$layout) as $field) {
        $key = $field['id'];
        if (in_array($key, ['kind','document_date','finance_printed_name'],true) || in_array($key,$calculated,true)) continue;
        $value = $input[$key] ?? '';
        $max = $key === 'use_by_date' ? 10 : $field['max'];
        if (!is_string($value) || mb_strlen($value) > $max || preg_match('/[\x00-\x1f\x7f]/u',$value))
            reject('กรุณาตรวจสอบ '.$field['label'], field: $key);
        $data[$key] = trim($value);
        if ($data[$key] !== '') {
            foreach ($disallowedKeys as $prefix)
                if ($key === $prefix || str_starts_with($key,$prefix.'_'))
                    reject('มีค่าใช้จ่ายที่ไม่อนุญาตสำหรับประเภทคำขอที่เลือก', field: 'kind');
        }
    }
    $data = calculateEstimate($data,$estimateRows);
    foreach (['borrower_name'=>'ชื่อผู้ยืม','borrower_position'=>'ตำแหน่ง','purpose'=>'รายละเอียดวัตถุประสงค์','use_by_date'=>'วันที่ใช้เงิน','loan_amount'=>'จำนวนเงินที่ขอยืม'] as $key=>$label)
        if ($data[$key] === '') reject('กรุณากรอก'.$label, field: $key);
    $date = DateTimeImmutable::createFromFormat('!Y-m-d',$data['use_by_date'],$today->getTimezone());
    $sameDate = $data['use_by_date'] === ($correction['data']['use_by_date'] ?? null);
    if (!$date || $date->format('Y-m-d') !== $data['use_by_date'] || (!$sameDate && $data['use_by_date'] < $minimum)) {
        $displayMinimum = $earliest->format('j/n/').((int)$earliest->format('Y')+543);
        reject('วันที่ใช้เงินต้องห่างจากวันยื่นอย่างน้อย 7 วัน วันที่เร็วที่สุดคือ '.$displayMinimum, field: 'use_by_date');
    }
    if (!preg_match('/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/D',$data['loan_amount']))
        reject('กรุณาตรวจรูปแบบจำนวนเงินที่ขอยืม', field: 'loan_amount');
    [$whole,$part] = array_pad(explode('.',str_replace(',','',$data['loan_amount'])),2,'');
    $loanBaht = (int)$whole;
    $loanSatang = (int)str_pad($part,2,'0');
    if (!$loanBaht && !$loanSatang) reject('จำนวนเงินที่ขอยืมต้องมากกว่า 0', field: 'loan_amount');
    $data['loan_amount_words'] = thaiMoney($loanBaht,$loanSatang);
    $data['borrower_printed_name'] = $data['borrower_name'];
    $data['receiver_printed_name'] = $data['borrower_name'];
    $data['repayment_period'] = $kind === 'travel' ? '15' : '30';
    $key = borrowerKey($data['borrower_name']);
    if ($key === '' || !preg_match('/\p{L}/u', $key)) reject('กรุณากรอกชื่อผู้ยืมให้ถูกต้อง', field: 'borrower_name');
    $uploads = [];
    $retained = $correction && $kind === $correction['kind'] ? availableProofs($storage, $correction, $rules[$kind]['files']) : [];
    $newUploadCount = 0;
    $finfo = new finfo(FILEINFO_MIME_TYPE);
    foreach ($rules[$kind]['files'] as $index=>$label) {
        $file = $_FILES['proof'.$index] ?? null;
        if (!$file && isset($retained[$index])) {
            $uploads[] = $retained[$index];
            continue;
        }
        if (!$file || $file['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name']))
            reject('กรุณาแนบ '.$label.' (ขนาดไม่เกิน 5 MB)', field: 'proof'.$index);
        if ($file['size'] <= 0 || $file['size'] > 5*1024*1024) reject('ขนาดไฟล์ไม่ถูกต้องสำหรับ '.$label, field: 'proof'.$index);
        $mime = $finfo->file($file['tmp_name']);
        if (!in_array($mime,['application/pdf','image/jpeg','image/png'],true)) reject('ชนิดไฟล์ไม่ถูกต้องสำหรับ '.$label, field: 'proof'.$index);
        $uploads[] = ['label'=>$label,'mime'=>$mime,'temp'=>$file['tmp_name']];
        $newUploadCount++;
    }
    if (count($_FILES) !== $newUploadCount) reject('จำนวนหลักฐานไม่ตรงกับประเภทคำขอ');
    if ($correction) {
        $row = saveCorrection($storage, $kind, $data, $uploads, $key, $today->getTimezone());
        respond(['id'=>$row['id'],'date'=>$row['date'],'data'=>$row['data']]);
    }
    if (!is_dir($storage) && !mkdir($storage,0700,true) && !is_dir($storage)) throw new RuntimeException('Storage creation failed');
    $trackingSecret = bin2hex(random_bytes(32));
    $row = withLoanLock($storage, function () use ($storage, $key, $uploads, $today, $kind, $data, $trackingSecret): array {
        if (hasApprovedLoan($storage, $key)) reject('ยังยื่นคำขอด้วยชื่อนี้ไม่ได้ กรุณาติดต่อฝ่ายการเงิน', 409);
        $id = bin2hex(random_bytes(16));
        $folder = $storage.'/'.$id;
        if (!mkdir($folder,0700)) throw new RuntimeException('Request directory creation failed');
        try {
            if (file_put_contents($folder.'/tracking.sha256', hash('sha256', $trackingSecret)) === false)
                throw new RuntimeException('Cannot write tracking hash');
            $files = [];
            foreach ($uploads as $index=>$upload) {
                if (!move_uploaded_file($upload['temp'],$folder.'/proof'.$index.'.bin')) throw new RuntimeException('Upload move failed');
                $files[] = ['label'=>$upload['label'],'mime'=>$upload['mime']];
            }
            $row = ['id'=>$id,'date'=>$today->format('Y-m-d'),'submittedAt'=>(new DateTimeImmutable('now',$today->getTimezone()))->format(DATE_ATOM),'kind'=>$kind,'policyVersion'=>2,'loanStatus'=>'pending','data'=>$data,'files'=>$files];
            writeRecord($folder, $row);
            return $row;
        } catch (Throwable $e) {
            foreach (glob($folder.'/*') ?: [] as $path) unlink($path);
            rmdir($folder);
            throw $e;
        }
    });
    respond(['id'=>$row['id'],'date'=>$row['date'],'data'=>$data,'trackingToken'=>$row['id'].'.'.$trackingSecret],201);
} catch (Throwable $e) {
    error_log('E-Form: '.$e->getMessage());
    reject('ระบบบันทึกไม่สำเร็จ กรุณาติดต่อฝ่ายการเงิน',500);
}
