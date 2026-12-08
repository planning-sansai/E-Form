import { Component, OnInit, computed, signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { directCosts, estimateFields, loanAmountWords } from './estimate';

type Field = {id:string; label:string; x:number; y:number; w:number; h:number; size:number; max:number};
type Rule = {label:string; files:string[]; expenses:Record<string,string>; note?:string};
type ExpenseGroup = {number:string; keys:string[]; top:number; bottom:number; titleY:number; titleWidth:number};
type RequestRecord = {id:string; date:string; kind:string; policyVersion?:number; demo?:boolean; data:Record<string,string>; files:{label:string; mime:string}[]};
const endpoint = (action:string) => './api.php?action=' + action;
const pageOrder = [1, 0];
const fixedFieldIds = ['document_date', 'finance_printed_name'];
const contractTotals:Record<string,string> = {
  finance_recommended_amount:'estimate_grand_total', finance_recommended_words:'estimate_total_words',
  approved_amount:'estimate_grand_total', approved_amount_words:'estimate_total_words',
  received_amount:'estimate_grand_total', received_amount_words:'estimate_total_words'
};
const sharedValueIds:Record<string,string> = {
  borrower_printed_name:'borrower_name', receiver_printed_name:'borrower_name'
};
const costLabels = [{text:'คนละ',x:242},{text:'บาท',x:302},{text:'จำนวน',x:323},{text:'วัน',x:375}];
const costGuides = [{x:265,w:35},{x:349,w:24}];
const costPositions:Record<string,{x:number;w:number}> = {rate:costGuides[0],days:costGuides[1],total:{x:425,w:35}};

class ApiError extends Error {
  constructor(message:string, readonly status:number) { super(message); }
}
async function readJson<T>(url:string, options?:RequestInit):Promise<T> {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) {
    throw new ApiError(body?.error || 'ติดต่อระบบไม่ได้ กรุณาตรวจว่า Apache ของ XAMPP กำลังทำงาน',response.status);
  }
  return body;
}

@Component({
  selector:'app-root',
  template: `
    <header class="masthead">
      <div class="masthead-inner">
        <div class="brand">
          <span class="document-emblem" aria-hidden="true"><i></i></span>
          <div><small>โรงเรียนสันทรายวิทยาคม · งานการเงิน</small><h1>{{finance ? 'ระบบรับคำขอยืมเงิน' : 'สัญญาการยืมเงิน'}}</h1></div>
        </div>
        @if (!finance) {<button type="button" class="quiet" (click)="zoom = zoom === 1 ? 1.25 : 1">{{zoom === 1 ? 'ขยายกระดาษ' : 'ขนาดปกติ'}}</button>}
      </div>
    </header>
    <main>
      @if (error()) {<p class="error card" role="alert" aria-live="assertive">{{error()}}</p>}
      @if (finance) {
        <section class="finance-shell" [class.signed-in]="authenticated()">
          <div class="finance-hero">
            <div><h2>ตรวจคำขอและหลักฐาน</h2><p>เปิดเอกสารที่ผู้ยื่นส่งมาและดาวน์โหลดแบบสัญญาสำหรับพิมพ์</p></div>
            <a href="?apply" class="button-link apply-link">กรอกและส่งคำขอพร้อมหลักฐาน</a>
          </div>
          @if (loading()) {
            <p class="finance-panel" role="status">กำลังโหลดหน้าฝ่ายการเงิน…</p>
          } @else if (!authenticated()) {
            <form class="finance-panel login-panel" (submit)="login($event)">
              <h2>เข้าสู่ระบบฝ่ายการเงิน</h2>
              <label class="login-label">ชื่อผู้ใช้<input type="text" name="username" value="finance" autocomplete="username" required></label>
              <label class="login-label">รหัสผ่าน<input type="password" name="password" autocomplete="current-password" required></label>
              <button type="submit" [disabled]="busy()">{{busy() ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}}</button>
            </form>
          } @else {
            <section class="finance-panel">
              <div class="panel-heading">
                <h2>{{review ? 'รายละเอียดคำขอ' : 'รายการคำขอ'}}</h2>
                <button type="button" class="secondary-button" (click)="logout()" [disabled]="busy()">ออกจากระบบ</button>
              </div>
              @if (review; as r) {
                <p class="record-kicker">{{r.demo ? 'ข้อมูลตัวอย่าง · ' : ''}}ยื่น {{displayDate(r.date)}} · {{kindLabel(r.kind)}}</p>
                <h3>{{r.data['borrower_name']}}</h3>
                <p>{{r.data['purpose']}}</p>
                <p class="help record-reference">เลขอ้างอิง {{r.id}}</p>
                <h3>หลักฐานประกอบ <span class="badge">{{r.files.length}} ไฟล์</span></h3>
                <ul class="attachment-list">
                  @for (file of r.files; track $index) {
                    <li><a [href]="'./api.php?action=file&id=' + r.id + '&index=' + $index">{{file.label}}</a><span>{{r.demo ? 'ไฟล์สาธิต' : 'ดาวน์โหลด'}}</span></li>
                  }
                </ul>
                <div class="record-actions"><button type="button" (click)="download()" [disabled]="busy()">ดาวน์โหลด PDF สำหรับพิมพ์</button><a href="./">กลับรายการคำขอ</a></div>
              } @else {
                @if (!records().length) { <p class="help">ยังไม่มีคำขอที่ส่งเข้ามา</p> }
                <div class="record-list">
                  @for (r of records(); track r.id) {
                    <a class="record-row" [href]="'?finance=' + r.id">
                      <div><span class="record-kicker">{{kindLabel(r.kind)}} · {{displayDate(r.date)}}</span>
                        <strong>{{r.data['borrower_name']}}</strong><span>{{r.data['purpose']}}</span></div>
                      <div class="record-side">@if (r.demo) {<span class="badge demo-badge">ข้อมูลตัวอย่าง</span>}
                        <strong>{{r.data['loan_amount']}} บาท</strong><span>หลักฐาน {{r.files.length}} ไฟล์</span></div>
                    </a>
                  }
                </div>
              }
            </section>
          }
        </section>
      } @else {
        <section class="application-intro card" aria-labelledby="apply-title">
          <div class="panel-heading apply-heading">
            <h2 id="apply-title">ยื่นคำขอยืมเงิน</h2>
            <a href="./" class="button-link secondary-button">ไปหน้าฝ่ายการเงิน</a>
          </div>
          <p>กรอกแบบฟอร์มทั้งสองหน้า เลือกประเภทและแนบหลักฐานด้านล่าง หลังยื่นแล้วให้พิมพ์เอกสารไปเซ็นที่ห้องการเงิน</p>
          @if (minDate()) {<p class="date-notice">วันที่ใช้เงินเร็วที่สุดสำหรับการยื่นวันนี้ <strong>{{displayDate(minDate())}}</strong></p>}
        </section>
      }
      @if (!finance || review) {
        <form (submit)="submit($event)" novalidate>
          @if (!locked && personnelLookup()) {
            <datalist id="personnel-names">
              @for (name of personnelNames(); track name) { <option [value]="name"></option> }
            </datalist>
            <p id="personnel-help" class="expense-help" aria-live="polite">{{personnelHelp()}}</p>
          }
          @for (sheet of displayedPages(); track sheet.source; let pageNo = $index) {
            <div class="sheet-caption" [class.is-zoomed]="zoom > 1"><strong>{{sheet.source === 0 ? 'สัญญาการยืมเงิน' : 'ประมาณการในการยืมเงิน'}}</strong><span>หน้า {{pageNo + 1}} / {{displayedPages().length}}</span></div>
            @if (sheet.source === 1 && !finance && !kind) {<p class="expense-help">เลือกประเภทคำขอในช่อง “เพื่อเป็นค่าใช้จ่ายในการ” เพื่อแสดงรายการที่ยืมได้</p>}
            @if (sheet.source === 1 && selectedRule?.note; as note) {<p class="expense-help">{{note}}</p>}
            <div class="scroll" [class.is-zoomed]="zoom > 1">
              <section class="sheet" [style.width.px]="794 * zoom" [attr.aria-label]="'แบบฟอร์มหน้า ' + (pageNo + 1)">
                <img [src]="'./assets/form-' + (sheet.source + 1) + '.png'" [alt]="sheet.source === 0 ? 'สัญญาการยืมเงิน' : 'ประมาณการในการยืมเงิน'">
                @if (sheet.source === 1) {
                  @for (group of expenseGroups(); track group.number) {
                    @if (!isGroupVisible(group.number)) {
                      <div class="expense-mask" aria-hidden="true" [style.top.%]="group.top/841.92*100" [style.height.%]="(group.bottom-group.top)/841.92*100"></div>
                    } @else if (expenseTitle(group.number); as title) {
                      <span class="expense-title" [style.top.%]="group.titleY/841.92*100" [style.width.%]="group.titleWidth/595.32*100" [style.fontSize.px]="titleSize(title,group)*1.333*zoom">{{title}}</span>
                    }
                  }
                  @for (row of visibleEstimateRows(); track row.id) {
                    <div class="estimate-label-mask" [style.top.%]="(row.y+.5)/841.92*100" aria-hidden="true"></div>
                    @for (label of estimateLabels; track label.x) {
                      <span class="estimate-unit" [style.left.%]="label.x/595.32*100" [style.top.%]="(row.y+8.5)/841.92*100" [style.fontSize.px]="9.5*1.333*zoom">{{label.text}}</span>
                    }
                    @for (guide of estimateGuides; track guide.x) {
                      <span class="estimate-guide" aria-hidden="true" [style.left.%]="guide.x/595.32*100" [style.width.%]="guide.w/595.32*100" [style.top.%]="(row.y+12.5)/841.92*100"></span>
                    }
                  }
                }
                @for (f of sheet.fields; track f.id) {
                  <div class="field" [style.left.%]="f.x/595.32*100" [style.top.%]="f.y/841.92*100" [style.width.%]="f.w/595.32*100" [style.height.%]="f.h/841.92*100" [style.fontSize.px]="fieldSize(f)*1.333*zoom">
                    @if (f.id === 'kind') {
                      @if (locked) { <span>{{selectedLabel}}</span> } @else {
                        <div class="kind-selector">
                          <select [attr.aria-label]="f.label" [value]="kind" (change)="onKindChange($event)">
                            <option value="">เลือกประเภทคำขอ</option>
                            @for (option of kindOptions(); track option.id) {
                              <option [value]="option.id" [selected]="option.id === kind">{{option.label}}</option>
                            }
                          </select>
                        </div>
                      }
                    } @else if (f.id === 'repayment_period') {
                      @if (fieldValue(f.id); as days) {
                        <span class="mark" [class.second]="days === '15'" role="img" [attr.aria-label]="'ส่งใช้เงินภายใน ' + days + ' วัน'">✓</span>
                      }
                    } @else if (!locked && (calculatedIds().has(f.id) || sharedNameFields[f.id])) {
                      <output class="estimated-value" [attr.aria-label]="f.label">{{fieldValue(f.id)}}</output>
                    } @else if (locked || fixedFields.includes(f.id)) {
                      <span [attr.aria-label]="f.label">{{fieldValue(f.id)}}</span>
                    } @else if (f.id === 'use_by_date') {
                      <input class="date-text" type="text" placeholder="วัน/เดือน/ปี" maxlength="10" autocomplete="off"
                        [attr.aria-label]="f.label + ' (วัน/เดือน/ปี)'" [value]="useByDateText"
                        (input)="updateDateText($event)" (blur)="formatDateText()">
                      <div class="date-calendar">
                        <input type="date" aria-label="เลือกวันที่ใช้เงินจากปฏิทิน" [min]="minDate()"
                          [value]="inputValue(f.id)" (input)="pickDate($event)" (click)="openDatePicker($event)"
                          (keydown.enter)="openDatePicker($event)">
                      </div>
                    } @else {
                      <input type="text" [attr.inputmode]="inputMode(f.id)" [attr.maxlength]="fieldMax(f)" [attr.aria-label]="f.label" [attr.title]="f.label" [attr.list]="f.id === 'borrower_name' && personnelLookup() ? 'personnel-names' : null" [attr.aria-describedby]="f.id === 'borrower_name' && personnelLookup() ? 'personnel-help' : null" [value]="inputValue(f.id)" (input)="update(f.id,$event)">
                    }
                  </div>
                }
              </section>
            </div>
          }
          @if (!finance && !receipt()) {
            <section class="card attachment-card"><h2>หลักฐานประกอบ</h2>
              @if (!kind) {<p>เลือกประเภทคำขอในแบบฟอร์มเพื่อดูรายการหลักฐาน</p>}
              @for (name of selectedRule?.files || []; track kind + ':' + $index) {
                <label class="upload">{{name}} <input type="file" accept=".pdf,.jpg,.jpeg,.png" (change)="pick($index,$event)"></label>
              }
              @if (kind) {<p class="help">รองรับ PDF, JPG และ PNG ไม่เกิน 5 MB ต่อไฟล์</p>}
              <button type="submit" [disabled]="busy() || !pages().length">{{busy() ? 'กำลังส่งคำขอ…' : 'ยื่นคำขอ'}}</button>
            </section>
          }
          @if (receipt(); as id) {
            <section class="card" aria-live="polite"><h2>ยื่นคำขอแล้ว</h2><p>เลขอ้างอิง <strong>{{id}}</strong></p>
              <button type="button" (click)="download()" [disabled]="busy()">ดาวน์โหลด PDF สำหรับพิมพ์</button>
              <p class="help">เว้นช่องลายเซ็นไว้เซ็นสดที่ห้องการเงิน</p>
            </section>
          }
        </form>
      }
    </main>
  `
})
class App implements OnInit {
  pages = signal<Field[][]>([]);
  estimateLabels = costLabels;
  estimateGuides = costGuides;
  estimateRows = computed(() => (this.pages()[1] || []).filter(field => field.id.endsWith('_people')));
  estimatePrefixes = computed(() => this.estimateRows().map(field => field.id.slice(0,-7)));
  calculatedIds = computed(() => new Set([...this.estimatePrefixes().map(key => key+'_total'),'estimate_grand_total','estimate_total_words','loan_amount_words',...Object.keys(contractTotals)]));
  maxByValue = computed(() => {
    const limits = new Map<string,number>();
    for (const field of this.pages().flat()) {
      const key = sharedValueIds[field.id] || field.id;
      if (key === field.id) limits.set(key,Math.min(limits.get(key) ?? field.max,field.max));
    }
    return limits;
  });
  calculation = estimateFields({},[]);
  displayedPages() { return this.pages().length === pageOrder.length ? pageOrder.map(source => ({source, fields:this.visibleFields(source)})) : []; }
  expenseGroups = signal<ExpenseGroup[]>([]);
  expenseGroupByField = computed(() => {
    const prefixes = this.expenseGroups().flatMap(group => group.keys.map(key => ({key,number:group.number})));
    return new Map((this.pages()[1] || []).flatMap(field => {
      const group = prefixes.find(({key}) => field.id === key || field.id.startsWith(key+'_'));
      return group ? [[field.id,group.number] as const] : [];
    }));
  });
  kindOptions = computed(() => Object.entries(this.rules()).map(([id,rule]) => ({id,label:rule.label})));
  fixedFields = fixedFieldIds;
  sharedNameFields = sharedValueIds;
  personnelLookup = signal(false);
  personnelNames = signal<string[]>([]);
  personnelHelp = signal('พิมพ์ชื่อหรือนามสกุลอย่างน้อย 3 ตัวอักษรเพื่อค้นหาจากรายชื่อบุคลากร');
  private personnelTimer?: ReturnType<typeof setTimeout>;
  private personnelRequest?: AbortController;
  documentDate = signal('');
  financePrintedName = signal('');
  rules = signal<Record<string,Rule>>({});
  minDate = signal('');
  records = signal<RequestRecord[]>([]);
  error = signal('');
  busy = signal(false);
  loading = signal(true);
  authenticated = signal(false);
  receipt = signal('');
  values:Record<string,string> = {};
  useByDateText = '';
  uploads:(File|undefined)[] = [];
  kind = '';
  zoom = 1;
  review?:RequestRecord;
  params = new URLSearchParams(location.search);
  mode = this.params.get('finance');
  finance = !this.params.has('apply');
  get locked() { return this.finance || !!this.receipt(); }
  get selectedRule():Rule | undefined { return this.rules()[this.kind]; }
  get selectedLabel() { return this.kindLabel(this.kind); }
  kindLabel(kind:string) { return this.rules()[kind]?.label || (kind === 'activity' ? 'ดำเนินการกิจกรรม' : ''); }
  isGroupVisible(number:string) { return (this.review && this.review.policyVersion !== 2) || !!this.selectedRule?.expenses[number]; }
  expenseTitle(number:string) {
    if (this.review && this.review.policyVersion !== 2) return '';
    const title = this.selectedRule?.expenses[number];
    return title ? number+'. '+title : '';
  }
  titleSize(title:string,group:ExpenseGroup) {
    return Math.min(10, group.titleWidth/(title.length*.49));
  }
  visibleFields(source:number) {
    const fields = this.pages()[source] || [];
    if (source !== 1) return fields;
    const groups = this.expenseGroupByField();
    return fields.filter(field => !groups.has(field.id) || this.isGroupVisible(groups.get(field.id)!));
  }
  visibleEstimateRows() {
    const groups = this.expenseGroupByField();
    return this.estimateRows().filter(row => this.isGroupVisible(groups.get(row.id)!));
  }

  async ngOnInit() {
    try {
      const [pages, config] = await Promise.all([
        readJson<Field[][]>('./assets/layout.json'),
        readJson<{rules:Record<string,Rule>; expenseGroups:ExpenseGroup[]; minDate:string; today:string; financePrintedName:string; personnelLookup?:boolean}>(endpoint('config'))
      ]);
      this.rules.set(config.rules);
      this.expenseGroups.set(config.expenseGroups);
      this.minDate.set(config.minDate);
      this.documentDate.set(config.today);
      this.financePrintedName.set(config.financePrintedName);
      this.personnelLookup.set(config.personnelLookup === true);
      pages[1] = pages[1].map(field => {
        const suffix = field.id.match(/_(rate|days|total)$/)?.[1];
        if (!suffix || (suffix === 'total' && field.id === 'estimate_grand_total')) return field;
        return {...field,...costPositions[suffix],label:field.label.replace('อัตราต่อวัน','บาทต่อคน')};
      }).sort((a,b)=>a.y-b.y || a.x-b.x);
      this.pages.set(pages);
      if (this.finance) await this.loadFinance();
    } catch (e) {
      if (!(this.finance && e instanceof ApiError && e.status === 401)) this.fail(e);
    } finally { this.loading.set(false); }
  }
  async loadFinance() {
    if (this.mode) {
      this.review = await readJson<RequestRecord>(endpoint('record') + '&id=' + encodeURIComponent(this.mode));
      this.values = this.review.data;
      this.kind = this.review.kind;
    } else this.records.set(await readJson<RequestRecord[]>(endpoint('list')));
    this.authenticated.set(true);
  }
  async login(event:Event) {
    event.preventDefault();
    if (this.busy()) return;
    const form = event.currentTarget as HTMLFormElement;
    this.busy.set(true);
    this.error.set('');
    try {
      await readJson(endpoint('login'), {method:'POST',headers:{'X-EForm-Request':'finance'},body:new FormData(form)});
      form.reset();
      await this.loadFinance();
    } catch (e) { this.fail(e); }
    finally { this.busy.set(false); }
  }
  async logout() {
    this.busy.set(true);
    try {
      await readJson(endpoint('logout'), {method:'POST',headers:{'X-EForm-Request':'finance'}});
      location.assign('./');
    } catch (e) { this.fail(e); this.busy.set(false); }
  }
  fail(e:unknown) { this.error.set(e instanceof Error ? e.message : 'ดำเนินการไม่สำเร็จ'); }
  onKindChange(event:Event) { this.choose((event.target as HTMLSelectElement).value); }
  choose(kind:string) {
    if (this.kind === kind) return;
    const previous = this.kind;
    this.kind = kind;
    for (const [field,group] of this.expenseGroupByField()) {
      if (!this.isGroupVisible(group) || (group === '9' && previous !== kind)) delete this.values[field];
    }
    this.calculation = estimateFields(this.values,this.estimatePrefixes());
    this.uploads = [];
    this.error.set('');
  }
  update(id:string, event:Event) {
    this.values[sharedValueIds[id] || id] = (event.target as HTMLInputElement).value;
    if (id === 'borrower_name' && this.personnelLookup()) this.schedulePersonnelSearch(this.values[id]);
    this.calculation = estimateFields(this.values,this.estimatePrefixes());
  }
  private schedulePersonnelSearch(value:string) {
    clearTimeout(this.personnelTimer);
    this.personnelRequest?.abort();
    const selected = this.personnelNames().includes(value);
    this.personnelNames.set([]);
    const query = value.trim().replace(/\s+/g,' ');
    if (selected || [...query].length < 3) {
      this.personnelHelp.set(selected ? 'ใส่ชื่อที่เลือกในทั้งสี่ช่องแล้ว' : 'พิมพ์ชื่อหรือนามสกุลอย่างน้อย 3 ตัวอักษรเพื่อค้นหาจากรายชื่อบุคลากร');
      return;
    }
    this.personnelHelp.set('กำลังค้นหารายชื่อบุคลากร…');
    const request = new AbortController();
    this.personnelRequest = request;
    this.personnelTimer = setTimeout(async () => {
      try {
        const names = await readJson<string[]>(endpoint('personnel'), {
          method:'POST', body:new URLSearchParams({q:query}), signal:request.signal
        });
        if (request.signal.aborted) return;
        this.personnelNames.set(names);
        this.personnelHelp.set(names.length ? 'เลือกรายชื่อที่แสดงในช่องชื่อผู้ยืม' : 'ไม่พบชื่อที่ตรงกัน พิมพ์ชื่อเต็มได้');
      } catch {
        if (!request.signal.aborted) this.personnelHelp.set('ค้นหารายชื่อไม่ได้ในขณะนี้ พิมพ์ชื่อเต็มได้');
      }
    },250);
  }
  inputValue(id:string) { return this.values[sharedValueIds[id] || id] || ''; }
  fieldMax(field:Field) { return this.maxByValue().get(sharedValueIds[field.id] || field.id) ?? field.max; }
  inputMode(id:string) {
    if (id.endsWith('_people') || id.endsWith('_days')) return 'numeric';
    if (id.endsWith('_rate') || id === 'loan_amount' || directCosts.includes(id)) return 'decimal';
    return null;
  }
  fieldSize(field:Field) {
    if (!this.locked && !this.calculatedIds().has(field.id) && !sharedValueIds[field.id]) return field.size;
    const length = this.fieldValue(field.id).length;
    return length ? Math.min(field.size,(field.w-3)/(length*.56)) : field.size;
  }
  pick(index:number, event:Event) { this.uploads[index] = (event.target as HTMLInputElement).files?.[0]; }
  updateDateText(event:Event) {
    this.useByDateText = (event.target as HTMLInputElement).value;
    const latinDigits = this.useByDateText.replace(/[๐-๙]/g,digit=>String(digit.charCodeAt(0)-0x0e50));
    const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(latinDigits.trim());
    this.values['use_by_date'] = '';
    if (!parts) return;
    const [,day,month,typedYear] = parts;
    const year = Number(typedYear) >= 2400 ? Number(typedYear)-543 : Number(typedYear);
    const iso = `${String(year).padStart(4,'0')}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`;
    const date = new Date(`${iso}T00:00:00Z`);
    if (year > 0 && Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === iso) {
      this.values['use_by_date'] = iso;
    }
  }
  formatDateText() {
    const date = this.inputValue('use_by_date');
    if (date) this.useByDateText = this.displayDate(date);
  }
  pickDate(event:Event) {
    const date = (event.target as HTMLInputElement).value;
    this.values['use_by_date'] = date;
    this.useByDateText = this.displayDate(date);
  }
  openDatePicker(event:Event) {
    const picker = event.currentTarget as HTMLInputElement;
    if (typeof picker.showPicker === 'function') {
      event.preventDefault();
      picker.showPicker();
    }
  }
  displayDate(iso:string) {
    const [year,month,day] = iso.split('-').map(Number);
    return year && month && day ? `${day}/${month}/${year+543}` : '';
  }
  fieldValue(id:string):string {
    if (id === 'repayment_period') {
      const saved = this.review?.data[id];
      if (saved === '15' || saved === '30') return saved;
      return this.kindLabel(this.kind) ? (this.kind === 'travel' ? '15' : '30') : '';
    }
    if (id === 'use_by_date') return this.displayDate(this.values[id] || '');
    if (id === 'document_date') return this.displayDate(this.review?.date || this.documentDate());
    if (id === 'finance_printed_name') return this.financePrintedName();
    if (id === 'loan_amount_words') return loanAmountWords(this.inputValue('loan_amount'));
    if (contractTotals[id]) return this.fieldValue(contractTotals[id]);
    if (sharedValueIds[id]) return this.inputValue(id);
    if (!this.locked && this.calculatedIds().has(id)) return this.calculation.computed[id] || '';
    return this.values[id] || '';
  }
  async submit(event:Event) {
    event.preventDefault();
    if (this.busy() || this.locked) return;
    this.error.set('');
    if (this.calculation.invalid) {
      this.error.set('กรุณากรอกจำนวนคน บาทต่อคน และจำนวนวันให้ครบในแถวที่ใช้ และตรวจรูปแบบจำนวนเงิน');
      window.scrollTo({top:0,behavior:'smooth'});
      return;
    }
    const rule = this.rules()[this.kind];
    const missing = rule?.files.find((_, i) => !this.uploads[i]);
    const required:Record<string,string> = {borrower_name:'ชื่อผู้ยืม', borrower_position:'ตำแหน่ง', purpose:'รายละเอียดวัตถุประสงค์', use_by_date:'วันที่ใช้เงิน', loan_amount:'จำนวนเงินที่ขอยืม'};
    const empty = Object.keys(required).find(key => !this.values[key]?.trim());
    if (!rule || missing || empty || this.values['use_by_date'] < this.minDate()) {
      const missingField = empty === 'use_by_date' && this.useByDateText.trim()
        ? 'กรุณากรอกวันที่ใช้เงินให้ถูกต้องในรูปแบบ วัน/เดือน/ปี'
        : 'กรุณากรอก' + (empty ? required[empty] : '');
      this.error.set(!rule ? 'กรุณาเลือกประเภทในหน้าแรก' : empty ? missingField : this.values['use_by_date'] < this.minDate() ? 'วันที่ใช้เงินเร็วที่สุดคือ ' + this.displayDate(this.minDate()) : 'กรุณาแนบ ' + missing);
      window.scrollTo({top:0,behavior:'smooth'});
      return;
    }
    this.busy.set(true);
    try {
      const body = new FormData();
      body.set('kind', this.kind);
      body.set('data', JSON.stringify(this.values));
      rule.files.forEach((_,i) => body.set('proof' + i, this.uploads[i]!));
      const result = await readJson<{id:string;date:string;data:Record<string,string>}>(endpoint('submit'), {method:'POST',body});
      this.values = result.data;
      this.documentDate.set(result.date);
      this.receipt.set(result.id);
    } catch (e) { this.fail(e); window.scrollTo({top:0,behavior:'smooth'}); }
    finally { this.busy.set(false); }
  }
  async download() {
    this.busy.set(true);
    try {
      const {PDFDocument,rgb} = await import('pdf-lib');
      const original = await fetch('./assets/original.pdf');
      if (!original.ok) throw new Error('อ่านไฟล์ต้นแบบไม่ได้');
      const pdf = await PDFDocument.load(await original.arrayBuffer());
      for (const [index,page] of pdf.getPages().entries()) {
        const canvas = document.createElement('canvas');
        const {width,height} = page.getSize();
        canvas.width = Math.round(width*3); canvas.height = Math.round(height*3);
        const ctx = canvas.getContext('2d')!;
        ctx.scale(canvas.width/width,canvas.height/height);
        ctx.textBaseline = 'middle'; ctx.fillStyle = '#111827';
        if (index === 1) {
          for (const group of this.expenseGroups()) {
            if (!this.isGroupVisible(group.number)) {
              page.drawRectangle({x:54,y:height-group.bottom,width:436,height:group.bottom-group.top,color:rgb(1,1,1),borderWidth:0});
            } else {
              const title = this.expenseTitle(group.number);
              if (!title) continue;
              page.drawRectangle({x:54,y:height-group.titleY-7.5,width:group.titleWidth,height:15,color:rgb(1,1,1),borderWidth:0});
              ctx.font = `bold ${this.titleSize(title,group)}px Tahoma, Leelawadee UI, sans-serif`;
              ctx.fillText(title,56,group.titleY,group.titleWidth-3);
            }
          }
          for (const row of this.visibleEstimateRows()) {
            page.drawRectangle({x:240,y:height-row.y-16.5,width:145,height:16,color:rgb(1,1,1),borderWidth:0});
            ctx.font = '9.5px Tahoma, Leelawadee UI, sans-serif';
            ctx.fillStyle = '#111827';
            for (const label of costLabels) ctx.fillText(label.text,label.x,row.y+8.5);
            ctx.save();
            ctx.setLineDash([.6,1.2]); ctx.lineWidth=.45;
            for (const guide of costGuides) {
              ctx.beginPath(); ctx.moveTo(guide.x,row.y+12.5); ctx.lineTo(guide.x+guide.w,row.y+12.5); ctx.stroke();
            }
            ctx.restore();
          }
        }
        if (this.review?.demo) {
          ctx.font = 'bold 10px Tahoma, sans-serif';
          ctx.fillText('ข้อมูลตัวอย่างสำหรับทดสอบ',38,22);
        }
        ctx.textAlign = 'center';
        for (const f of this.visibleFields(index)) {
          ctx.font = `${this.fieldSize(f)}px Tahoma, Leelawadee UI, sans-serif`;
          const value = f.id === 'kind' ? this.selectedLabel : this.fieldValue(f.id);
          if (f.id === 'repayment_period') {
            if (value === '15' || value === '30') ctx.fillText('✓',f.x+(value==='15'?150.3:0)+f.w/2,f.y+5);
          } else if (value) ctx.fillText(value,f.x+f.w/2,f.y+f.h/2,Math.max(1,f.w-2));
        }
        const overlay = await pdf.embedPng(canvas.toDataURL('image/png'));
        page.drawImage(overlay,{x:0,y:0,width,height});
      }
      const contractPage = pdf.getPage(0);
      pdf.removePage(0);
      pdf.addPage(contractPage);
      const content = Uint8Array.from(await pdf.save());
      const url = URL.createObjectURL(new Blob([content],{type:'application/pdf'}));
      const link = document.createElement('a');
      link.href=url; link.download=(this.review?.demo ? 'ตัวอย่าง-' : '')+'สัญญายืมเงิน-'+(this.review?.id || this.receipt()).slice(0,8)+'.pdf';
      link.click(); setTimeout(() => URL.revokeObjectURL(url),2000);
    } catch (e) { this.fail(e); window.scrollTo({top:0,behavior:'smooth'}); }
    finally { this.busy.set(false); }
  }
}

bootstrapApplication(App).catch(console.error);
