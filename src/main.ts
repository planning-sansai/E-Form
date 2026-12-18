import { Component, HostListener, OnInit, computed, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { bootstrapApplication } from '@angular/platform-browser';
import { directCosts, estimateFields, loanAmountWords } from './estimate';

type Field = {id:string; label:string; x:number; y:number; w:number; h:number; size:number; max:number};
type Rule = {label:string; files:string[]; expenses:Record<string,string>; note?:string};
type ExpenseGroup = {number:string; keys:string[]; top:number; bottom:number; titleY:number; titleWidth:number};
type FormIssue = {field:string; message:string};
type LoanStatus = 'pending' | 'changes_requested' | 'approved' | 'released';
type TrackingStatus = {id:string; status:LoanStatus};
type Correction = {id:string; date:string; kind:string; data:Record<string,string>; note:string; minDate:string; proofs:number[]};
type RequestRecord = {id:string; date:string; submittedAt?:string; kind:string; policyVersion?:number; demo?:boolean; loanStatus?:LoanStatus; approvedAt?:string; releasedAt?:string; correctionNote?:string; correctionSecret?:string; revisedAt?:string; data:Record<string,string>; files:{label:string; mime:string}[]};
const loanLabels:Record<LoanStatus,string> = {pending:'รออนุมัติ',changes_requested:'ต้องแก้ไข',approved:'อนุมัติแล้ว · รอชำระ',released:'ชำระครบ · ปลดสิทธิ์แล้ว'};
const loanFilters = [
  {value:'',label:'ทุกสถานะ'}, {value:'pending',label:'รออนุมัติ'},
  {value:'changes_requested',label:'ต้องแก้ไข'},
  {value:'approved',label:'รอชำระ'}, {value:'released',label:'ชำระครบ'}
] as const;
type LoanFilter = typeof loanFilters[number]['value'];
const searchText = (text:string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, '');
const endpoint = (action:string) => './api.php?action=' + action;
function requestLink(mode:'track'|'revise', token:string) {
  const url = new URL('?'+mode, location.href);
  url.hash = token;
  return url.href;
}
function downloadFile(content:Blob, filename:string) {
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const pageOrder = [1, 0];
const requiredFields = {borrower_name:'ชื่อผู้ยืม', borrower_position:'ตำแหน่ง', purpose:'รายละเอียดวัตถุประสงค์', use_by_date:'วันที่ใช้เงิน', loan_amount:'จำนวนเงินที่ขอยืม'};
const proofTypes = ['application/pdf','image/jpeg','image/png'];
const maxProofBytes = 5 * 1024 * 1024;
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
  constructor(message:string, readonly status:number, readonly field?:string) { super(message); }
}
async function readJson<T>(url:string, options?:RequestInit):Promise<T> {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) {
    throw new ApiError(body?.error || 'ติดต่อระบบไม่ได้ กรุณาตรวจว่า Apache ของ XAMPP กำลังทำงาน',response.status,typeof body?.field === 'string' ? body.field : undefined);
  }
  return body;
}

@Component({
  selector:'app-root',
  imports:[NgTemplateOutlet],
  template: `
    <ng-template #loanHistory let-record>
      <dl class="loan-history" aria-label="ประวัติการยืม">
        @for (entry of loanHistoryDates(record); track entry.label) {
          <div>
            <dt>{{entry.label}}</dt>
            <dd>
              @if (entry.date; as date) { <time [attr.datetime]="date">{{displayDate(date)}}</time> }
              @else { <span class="history-unrecorded">ยังไม่บันทึก</span> }
            </dd>
          </div>
        }
      </dl>
    </ng-template>
    <header class="masthead">
      <div class="masthead-inner">
        <div class="brand">
          <img class="school-logo" src="./assets/school-logo.png" alt="" width="60" height="60">
          <div><small>โรงเรียนสันทรายวิทยาคม · งานการเงิน</small><h1>{{tracking ? 'ติดตามสถานะคำขอ' : finance ? 'ระบบรับคำขอยืมเงิน' : revising ? 'แก้ไขคำขอยืมเงิน' : 'สัญญาการยืมเงิน'}}</h1></div>
        </div>
        @if (!finance && !tracking) {<button type="button" class="quiet desktop-paper-zoom" (click)="expanded = !expanded">{{expanded ? 'ขนาดปกติ' : 'ขยายกระดาษ'}}</button>}
      </div>
    </header>
    <main>
      @if (error()) {<p class="error card" role="alert" aria-live="assertive">{{error()}}</p>}
      @if (!locked && checkedSubmission) {
        @if (submissionIssues(); as issues) {
          @if (issues.length) {
            <section class="error card validation-card" aria-labelledby="validation-title">
              <h2 id="validation-title" role="alert">กรุณาตรวจสอบ {{issues.length}} รายการก่อนยื่นคำขอ</h2>
              <ul>
                @for (issue of issues; track issue.field) {
                  <li><button type="button" class="field-link" (click)="goToField(issue.field)">{{issue.message}}</button></li>
                }
              </ul>
            </section>
          }
        }
      }
      @if (tracking) {
        @if (loading()) { <p class="card tracking-card" role="status">กำลังตรวจสถานะคำขอ…</p> }
        @if (trackedRequest(); as request) {
          <section class="card tracking-card" aria-label="สถานะคำขอ">
            <dl class="tracking-details">
              <div><dt>สถานะ</dt><dd><span class="badge" [attr.data-status]="request.status">{{trackingLabels[request.status]}}</span></dd></div>
              <div><dt>เลขอ้างอิง</dt><dd class="record-reference">{{request.id}}</dd></div>
            </dl>
          </section>
        }
      } @else if (finance) {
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
                <h2>{{review ? 'รายละเอียดคำขอ' : repayments ? 'ปลดสิทธิ์ยื่นคำขอ' : 'รายการคำขอ'}}</h2>
                <button type="button" class="secondary-button" (click)="logout()" [disabled]="busy()">ออกจากระบบ</button>
              </div>
              <nav class="finance-nav" aria-label="งานฝ่ายการเงิน">
                <a href="./" [attr.aria-current]="!repayments && !review ? 'page' : null">รายการคำขอ</a>
                <a href="?repayments" [attr.aria-current]="repayments ? 'page' : null">ปลดสิทธิ์หลังชำระ</a>
              </nav>
              @if (financeNotice()) { <p class="finance-notice" role="status">{{financeNotice()}}</p> }
              @if (review; as r) {
                <p class="record-kicker">{{r.demo ? 'ข้อมูลตัวอย่าง · ยื่น ' + displayDate(r.date) + ' · ' : ''}}{{kindLabel(r.kind)}}</p>
                <h3>{{r.data['borrower_name']}}</h3>
                <p>{{r.data['purpose']}}</p>
                <p class="help record-reference">เลขอ้างอิง {{r.id}}</p>
                @if (!r.demo) {
                  <div class="loan-status">
                    <span class="badge" [attr.data-status]="r.loanStatus">{{loanLabel(r)}}</span>
                    @if (!r.loanStatus || r.loanStatus === 'pending') {
                      <button type="button" (click)="changeLoanStatus(r,'approve')" [disabled]="busy()">บันทึกอนุมัติ</button>
                      <button type="button" class="secondary-button" (click)="returnFormOpen = true" [disabled]="busy() || returnFormOpen">ส่งกลับให้แก้ไข</button>
                    } @else if (r.loanStatus === 'approved') {
                      <a href="?repayments">ไปหน้าปลดสิทธิ์</a>
                    }
                  </div>
                  @if (returnFormOpen) {
                    <form class="correction-panel" (submit)="returnForCorrection($event,r)">
                      <label for="correction-note">สิ่งที่ผู้ยื่นต้องแก้ไข</label>
                      <textarea id="correction-note" name="note" rows="4" maxlength="1000" required></textarea>
                      <div class="record-actions">
                        <button type="submit" [disabled]="busy()">ยืนยันส่งกลับให้แก้ไข</button>
                        <button type="button" class="secondary-button" (click)="returnFormOpen = false" [disabled]="busy()">ยกเลิก</button>
                      </div>
                    </form>
                  }
                  @if (r.correctionNote) {
                    <div class="correction-panel">
                      <h3>{{r.loanStatus === 'changes_requested' ? 'สิ่งที่ต้องแก้ไข' : 'สิ่งที่ขอให้แก้ไขครั้งล่าสุด'}}</h3>
                      <p class="correction-note">{{r.correctionNote}}</p>
                      @if (r.loanStatus === 'changes_requested' && r.correctionSecret) {
                        <p class="help">คัดลอกลิงก์แก้ไขแล้วส่งให้ผู้ยื่นโดยตรง</p>
                        <label for="correction-link">ลิงก์แก้ไขคำขอ</label>
                        <div class="copy-link-row">
                          <input #editLink id="correction-link" type="text" [value]="correctionLink(r)" readonly dir="ltr" (click)="editLink.select()">
                          <button type="button" (click)="copyLink(editLink)">คัดลอกลิงก์แก้ไข</button>
                        </div>
                        @if (trackingCopyNotice()) { <p class="help" role="status">{{trackingCopyNotice()}}</p> }
                      }
                    </div>
                  }
                  <section class="loan-history-section" aria-labelledby="loan-history-heading">
                    <h3 id="loan-history-heading">ประวัติการยืม</h3>
                    <ng-container [ngTemplateOutlet]="loanHistory" [ngTemplateOutletContext]="{$implicit:r}"></ng-container>
                  </section>
                }
                <h3>หลักฐานประกอบ <span class="badge">{{r.files.length}} ไฟล์</span></h3>
                <ul class="attachment-list">
                  @for (file of r.files; track $index) {
                    <li><a [href]="'./api.php?action=file&id=' + r.id + '&index=' + $index">{{file.label}}</a><span>{{r.demo ? 'ไฟล์สาธิต' : 'ดาวน์โหลด'}}</span></li>
                  }
                </ul>
                <div class="record-actions"><button type="button" (click)="download()" [disabled]="busy()">ดาวน์โหลด PDF สำหรับพิมพ์</button><a href="./">กลับรายการคำขอ</a></div>
              } @else if (repayments) {
                <p class="help">ตรวจว่าชำระครบแล้วก่อนยืนยันปลดสิทธิ์ ผู้ยืมจะยื่นคำขอใหม่ได้ทันที</p>
                @if (!activeLoans().length) { <p class="help">ไม่มีคำขอที่อนุมัติแล้วและรอชำระ</p> }
                <div class="record-list">
                  @for (r of activeLoans(); track r.id) {
                    <div class="record-row repayment-row">
                      <div>
                        <a [href]="'?finance=' + r.id"><strong>{{r.data['borrower_name']}}</strong></a>
                        <span>{{kindLabel(r.kind)}} · ยื่น {{displayDate(r.date)}}</span>
                        <span>{{r.data['purpose']}}</span>
                      </div>
                      <div class="record-side">
                        <strong>{{r.data['loan_amount']}} บาท</strong>
                        <button type="button" (click)="changeLoanStatus(r,'release')" [disabled]="busy()">ชำระครบและปลดสิทธิ์</button>
                      </div>
                    </div>
                  }
                </div>
              } @else {
                <div class="finance-filters" role="search" aria-label="ค้นหาคำขอ">
                  <label class="finance-filter-label">
                    ค้นหาคำขอ
                    <input #requestSearch type="search" placeholder="ชื่อผู้ยืมหรือเลขอ้างอิง" autocomplete="off" spellcheck="false"
                      [value]="recordQuery()" (input)="recordQuery.set(requestSearch.value)">
                  </label>
                  <label class="finance-filter-label">
                    สถานะคำขอ
                    <select #requestStatus [value]="recordStatus()" (change)="setRecordStatus(requestStatus.value)">
                      @for (filter of loanFilters; track filter.value) { <option [value]="filter.value">{{filter.label}}</option> }
                    </select>
                  </label>
                  <button type="button" class="secondary-button" [disabled]="!recordQuery() && !recordStatus()" (click)="clearRecordFilters()">ล้างตัวกรอง</button>
                </div>
                <div class="record-list-toolbar">
                  <p class="help record-count" role="status">
                    @if (!records().length) { ยังไม่มีคำขอที่ส่งเข้ามา }
                    @else if (!filteredRecords().length) { ไม่พบคำขอตามเงื่อนไขที่เลือก }
                    @else { พบ {{filteredRecords().length}} จาก {{records().length}} คำขอ }
                  </p>
                  <button type="button" class="secondary-button" (click)="exportRequests()" [disabled]="exporting() || !exportableRecords().length">
                    {{exporting() ? 'กำลังสร้างไฟล์…' : 'ส่งออก Excel'}}
                  </button>
                </div>
                <div class="record-list">
                  @for (r of filteredRecords(); track r.id) {
                    <a class="record-row" [href]="'?finance=' + r.id">
                      <div><span class="record-kicker">{{kindLabel(r.kind)}}{{r.demo ? ' · ' + displayDate(r.date) : ''}}</span>
                        <strong>{{r.data['borrower_name']}}</strong><span>{{r.data['purpose']}}</span>
                        <span class="record-reference">เลขอ้างอิง {{r.id}}</span>
                      </div>
                      <div class="record-side">@if (r.demo) {<span class="badge demo-badge">ข้อมูลตัวอย่าง</span>}
                        @else {<span class="badge" [attr.data-status]="r.loanStatus">{{loanLabel(r)}}</span>}
                        <strong>{{r.data['loan_amount']}} บาท</strong><span>หลักฐาน {{r.files.length}} ไฟล์</span></div>
                      @if (!r.demo) {
                        <ng-container [ngTemplateOutlet]="loanHistory" [ngTemplateOutletContext]="{$implicit:r}"></ng-container>
                      }
                    </a>
                  }
                </div>
              }
            </section>
          }
        </section>
      } @else if (revising) {
        @if (loading()) { <p class="card" role="status">กำลังเปิดคำขอสำหรับแก้ไข…</p> }
        @if (correction(); as request) {
          <section class="card correction-summary" aria-labelledby="correction-title">
            <h2 id="correction-title">แก้ไขคำขอเดิม</h2>
            <p class="record-reference">เลขอ้างอิง <strong>{{request.id}}</strong></p>
            <p><strong>สิ่งที่ฝ่ายการเงินขอให้แก้ไข</strong></p>
            <p class="correction-note">{{request.note}}</p>
            <p class="help">แก้ข้อมูลในแบบฟอร์ม หรือเลือกไฟล์ใหม่ในช่องที่ต้องเปลี่ยน แล้วกดส่งคำขอที่แก้ไข</p>
          </section>
        }
      } @else {
        <section class="application-intro card" aria-labelledby="apply-title">
          <div class="application-summary">
            <h2 id="apply-title">ยื่นคำขอยืมเงิน</h2>
            <p>กรอกแบบฟอร์มทั้งสองหน้าและแนบหลักฐานตามประเภทคำขอ หลังยื่นแล้วให้พิมพ์เอกสารไปเซ็นที่ห้องการเงิน</p>
          </div>
          <div class="application-actions">
            @if (minDate()) {<p class="date-notice"><span>วันที่ใช้เงินเร็วที่สุดสำหรับการยื่นวันนี้</span><strong>{{displayDate(minDate())}}</strong></p>}
            <a href="./" class="button-link secondary-button">ไปหน้าฝ่ายการเงิน</a>
          </div>
        </section>
      }
      @if (!tracking && (!finance || review) && (!revising || correction())) {
        <form (submit)="submit($event)" novalidate>
          @if (!locked && personnelLookup()) {
            <datalist id="personnel-names">
              @for (name of personnelNames(); track name) { <option [value]="name"></option> }
            </datalist>
            <p id="personnel-help" class="expense-help personnel-help" aria-live="polite">{{personnelHelp()}}</p>
          }
          @for (sheet of displayedPages(); track sheet.source; let pageNo = $index) {
            <div class="sheet-caption" [class.is-zoomed]="expanded">
              <strong>{{sheet.source === 0 ? 'สัญญาการยืมเงิน' : 'ประมาณการในการยืมเงิน'}}</strong>
              <div class="sheet-tools">
                <span>หน้า {{pageNo + 1}} / {{displayedPages().length}}</span>
                <button type="button" class="secondary-button mobile-paper-zoom" [attr.aria-controls]="'paper-' + pageNo"
                  (click)="toggleMobilePaper(sheet.source)">{{expandedPapers.has(sheet.source) ? 'พอดีจอ' : 'ขยายกระดาษ'}}</button>
              </div>
            </div>
            @if (sheet.source === 1 && !finance && !kind) {<p class="expense-help">เลือกประเภทคำขอในช่อง “เพื่อเป็นค่าใช้จ่ายในการ” เพื่อแสดงรายการที่ยืมได้</p>}
            @if (sheet.source === 1 && selectedRule?.note; as note) {<p class="expense-help">{{note}}</p>}
            <div class="scroll" [class.is-zoomed]="expanded" [class.mobile-expanded]="expandedPapers.has(sheet.source)">
              <section class="sheet" [id]="'paper-' + pageNo" [attr.data-paper-source]="sheet.source" [attr.aria-label]="'แบบฟอร์มหน้า ' + (pageNo + 1)">
                <img [src]="'./assets/form-' + (sheet.source + 1) + '.png'" [alt]="sheet.source === 0 ? 'สัญญาการยืมเงิน' : 'ประมาณการในการยืมเงิน'">
                @if (sheet.source === 1) {
                  @for (group of expenseGroups(); track group.number) {
                    @if (!isGroupVisible(group.number)) {
                      <div class="expense-mask" aria-hidden="true" [style.top.%]="group.top/841.92*100" [style.height.%]="(group.bottom-group.top)/841.92*100"></div>
                    } @else if (expenseTitle(group.number); as title) {
                      <span class="expense-title" [style.top.%]="group.titleY/841.92*100" [style.width.%]="group.titleWidth/595.32*100" [style.--paper-font]="titleSize(title,group)*1.333">{{title}}</span>
                    }
                  }
                  @for (row of visibleEstimateRows(); track row.id) {
                    <div class="estimate-label-mask" [style.top.%]="(row.y+.5)/841.92*100" aria-hidden="true"></div>
                    @for (label of estimateLabels; track label.x) {
                      <span class="estimate-unit" [style.left.%]="label.x/595.32*100" [style.top.%]="(row.y+8.5)/841.92*100" [style.--paper-font]="9.5*1.333">{{label.text}}</span>
                    }
                    @for (guide of estimateGuides; track guide.x) {
                      <span class="estimate-guide" aria-hidden="true" [style.left.%]="guide.x/595.32*100" [style.width.%]="guide.w/595.32*100" [style.top.%]="(row.y+12.5)/841.92*100"></span>
                    }
                  }
                }
                @for (f of sheet.fields; track f.id) {
                  <div class="field" [attr.data-eform-field]="f.id" [style.left.%]="f.x/595.32*100" [style.top.%]="f.y/841.92*100" [style.width.%]="f.w/595.32*100" [style.height.%]="f.h/841.92*100" [style.--paper-font]="fieldSize(f)*1.333">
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
            <section class="card attachment-card">
              <div class="panel-heading evidence-heading">
                <h2>หลักฐานประกอบ</h2>
                @if (selectedRule; as rule) {
                  <p class="evidence-count" role="status" [class.is-complete]="proofCount === rule.files.length">
                    แนบแล้ว <strong>{{proofCount}} / {{rule.files.length}}</strong> ไฟล์
                    @if (proofCount === rule.files.length) { <span>ครบแล้ว</span> }
                  </p>
                }
              </div>
              @if (!kind) {
                <p><button type="button" class="field-link" (click)="goToField('kind')">เลือกประเภทคำขอ</button> เพื่อดูรายการหลักฐาน</p>
              }
              @if (revising) { <p class="help">ช่องที่มีไฟล์เดิมจะเก็บไฟล์ไว้ หากเปลี่ยนประเภทคำขอให้แนบหลักฐานตามประเภทใหม่</p> }
              @for (name of selectedRule?.files || []; track kind + ':' + $index) {
                <div class="upload">
                  <div class="proof-heading">
                    <label [for]="'proof' + $index">{{name}}</label>
                    <span class="proof-status" [class.is-complete]="hasProof($index)">
                      {{uploads[$index] ? (revising ? 'เลือกไฟล์ใหม่แล้ว' : 'แนบแล้ว') : hasSavedProof($index) ? 'มีไฟล์เดิม' : 'ยังขาด'}}
                    </span>
                  </div>
                  <input [id]="'proof' + $index" type="file" accept=".pdf,.jpg,.jpeg,.png" (change)="pick($index,$event)"
                    [attr.aria-invalid]="proofErrors[$index] ? 'true' : null" [attr.aria-describedby]="proofErrors[$index] ? 'proof-error-' + $index : null">
                  @if (proofErrors[$index]; as issue) { <p class="proof-error" [id]="'proof-error-' + $index" role="alert">{{issue}}</p> }
                  @if (hasSavedProof($index) && (uploads[$index] || proofErrors[$index])) {
                    <button type="button" class="field-link" (click)="useSavedProof($index)">ใช้ไฟล์เดิม</button>
                  }
                </div>
              }
              @if (kind) {<p class="help">รองรับ PDF, JPG และ PNG ไม่เกิน 5 MB ต่อไฟล์</p>}
              <button type="submit" [disabled]="busy() || !pages().length">{{busy() ? 'กำลังส่งคำขอ…' : revising ? 'ส่งคำขอที่แก้ไข' : 'ยื่นคำขอ'}}</button>
            </section>
          }
          @if (receipt(); as id) {
            <section class="card receipt-card" id="submission-receipt" aria-labelledby="receipt-title" tabindex="-1">
              <h2 id="receipt-title">{{revising ? 'ส่งคำขอที่แก้ไขแล้ว' : 'ยื่นคำขอแล้ว'}}</h2><p class="record-reference">เลขอ้างอิง <strong>{{id}}</strong></p>
              @if (revising) { <p>คำขอเดิมกลับเข้าสถานะรออนุมัติแล้ว</p> }
              @if (trackingUrl(); as url) {
                <div class="receipt-tracking">
                  <label for="receipt-tracking-url">ลิงก์ติดตามสถานะ</label>
                  <div class="copy-link-row">
                    <input #trackingInput id="receipt-tracking-url" type="text" [value]="url" readonly dir="ltr" (click)="trackingInput.select()">
                    <button type="button" (click)="copyLink(trackingInput)">คัดลอกลิงก์</button>
                  </div>
                  <a [href]="url" target="_blank" rel="noopener noreferrer">เปิดหน้าติดตามสถานะ</a>
                  @if (trackingCopyNotice()) { <p class="help" role="status">{{trackingCopyNotice()}}</p> }
                </div>
              }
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
  loanFilters = loanFilters;
  recordQuery = signal('');
  recordStatus = signal<LoanFilter>('');
  filteredRecords = computed(() => {
    const query = searchText(this.recordQuery());
    const status = this.recordStatus();
    return this.records().filter(row => {
      if (status && (row.demo || (row.loanStatus ?? 'pending') !== status)) return false;
      return !query || searchText(row.data['borrower_name'] ?? '').includes(query) || searchText(row.id).includes(query);
    });
  });
  exportableRecords = computed(() => this.filteredRecords().filter(row => !row.demo));
  exporting = signal(false);
  activeLoans = computed(() => this.records().filter(row => row.loanStatus === 'approved'));
  financeNotice = signal('');
  error = signal('');
  busy = signal(false);
  loading = signal(true);
  authenticated = signal(false);
  receipt = signal('');
  trackingUrl = signal('');
  trackingCopyNotice = signal('');
  trackedRequest = signal<TrackingStatus|null>(null);
  trackingLabels = loanLabels;
  private trackingRequest?:AbortController;
  private correctionRequest?:AbortController;
  correction = signal<Correction|null>(null);
  returnFormOpen = false;
  values:Record<string,string> = {};
  useByDateText = '';
  uploads:(File|undefined)[] = [];
  proofErrors:Record<number,string> = {};
  checkedSubmission = false;
  serverIssue?:FormIssue;
  kind = '';
  expanded = false;
  expandedPapers = new Set<number>();
  review?:RequestRecord;
  params = new URLSearchParams(location.search);
  tracking = this.params.has('track');
  revising = this.params.has('revise');
  mode = this.params.get('finance');
  repayments = !this.mode && this.params.has('repayments');
  finance = !this.tracking && !this.revising && !this.params.has('apply');
  get locked() { return this.tracking || this.finance || (this.revising && !this.correction()) || !!this.receipt(); }
  get selectedRule():Rule | undefined { return this.rules()[this.kind]; }
  get proofCount() { return this.selectedRule?.files.filter((_,index) => this.hasProof(index)).length ?? 0; }
  hasSavedProof(index:number) {
    const request = this.correction();
    return !!request && request.kind === this.kind && request.proofs.includes(index);
  }
  hasProof(index:number) { return !this.proofErrors[index] && (!!this.uploads[index] || this.hasSavedProof(index)); }
  get selectedLabel() { return this.kindLabel(this.kind); }
  toggleMobilePaper(source:number) {
    if (!this.expandedPapers.delete(source)) this.expandedPapers.add(source);
  }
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
    if (this.tracking) { await this.loadTracking(); return; }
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
      if (this.revising) await this.loadCorrection();
    } catch (e) {
      if (!(this.finance && e instanceof ApiError && e.status === 401)) this.fail(e);
    } finally { this.loading.set(false); }
  }
  @HostListener('window:hashchange')
  onRequestLinkChange() {
    if (this.tracking) void this.loadTracking();
    if (this.revising && this.pages().length) void this.loadCorrection();
  }
  async loadTracking() {
    if (!this.tracking) return;
    this.trackingRequest?.abort();
    const request = new AbortController();
    this.trackingRequest = request;
    this.trackedRequest.set(null);
    this.error.set('');
    this.loading.set(true);
    try {
      const token = location.hash.slice(1);
      if (!/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token)) throw new Error('ลิงก์ติดตามไม่ถูกต้องหรือไม่พบคำขอ');
      const result = await readJson<TrackingStatus>(endpoint('track'), {
        method:'POST', body:new URLSearchParams({token}), signal:request.signal
      });
      if (!request.signal.aborted) this.trackedRequest.set(result);
    } catch (e) {
      if (!request.signal.aborted) this.fail(e);
    } finally {
      if (!request.signal.aborted) this.loading.set(false);
    }
  }
  async loadCorrection() {
    this.correctionRequest?.abort();
    const request = new AbortController();
    this.correctionRequest = request;
    this.correction.set(null);
    this.receipt.set('');
    this.values = {};
    this.kind = '';
    this.uploads = [];
    this.proofErrors = {};
    this.checkedSubmission = false;
    this.serverIssue = undefined;
    this.error.set('');
    this.loading.set(true);
    try {
      const token = location.hash.slice(1);
      const correction = await readJson<Correction>(endpoint('correction'), {
        method:'POST', body:new URLSearchParams({token}), signal:request.signal
      });
      if (request.signal.aborted) return;
      this.kind = correction.kind;
      this.values = {...correction.data};
      this.useByDateText = this.displayDate(this.inputValue('use_by_date'));
      this.documentDate.set(correction.date);
      this.minDate.set(correction.minDate);
      this.calculation = estimateFields(this.values,this.estimatePrefixes());
      this.correction.set(correction);
    } catch (e) {
      if (!request.signal.aborted) this.fail(e);
    } finally {
      if (!request.signal.aborted) this.loading.set(false);
    }
  }
  correctionLink(record:RequestRecord) { return requestLink('revise', record.id+'.'+record.correctionSecret); }
  async copyLink(input:HTMLInputElement) {
    try {
      await navigator.clipboard.writeText(input.value);
      this.trackingCopyNotice.set('คัดลอกลิงก์แล้ว');
    } catch {
      input.focus();
      input.select();
      this.trackingCopyNotice.set('เลือกลิงก์ไว้แล้ว กดคัดลอกจากเมนูของเบราว์เซอร์ได้เลย');
    }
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
  loanLabel(record:RequestRecord) { return loanLabels[record.loanStatus ?? 'pending']; }
  loanHistoryDates(record:RequestRecord) {
    return [
      {label:'วันที่ยื่น', date:(record.submittedAt || record.date).slice(0,10)},
      {label:'วันที่อนุมัติ', date:record.approvedAt?.slice(0,10)},
      {label:'วันที่ชำระครบ', date:record.releasedAt?.slice(0,10)}
    ];
  }
  setRecordStatus(value:string) {
    this.recordStatus.set(loanFilters.find(filter => filter.value === value)?.value ?? '');
  }
  clearRecordFilters() {
    this.recordQuery.set('');
    this.recordStatus.set('');
  }
  async returnForCorrection(event:Event, record:RequestRecord) {
    event.preventDefault();
    await this.changeLoanStatus(record,'return',new FormData(event.currentTarget as HTMLFormElement));
  }
  async changeLoanStatus(record:RequestRecord, action:'approve'|'release'|'return', body?:FormData) {
    if (this.busy()) return;
    const approving = action === 'approve';
    const name = record.data['borrower_name'];
    if (action !== 'return' && !window.confirm(approving
      ? `ยืนยันอนุมัติคำขอของ ${name} และล็อกการยื่นคำขอใหม่?`
      : `ยืนยันว่า ${name} ชำระครบแล้ว และให้ยื่นคำขอใหม่ได้?`)) return;
    this.busy.set(true);
    this.error.set('');
    this.financeNotice.set('');
    try {
      const updated = await readJson<RequestRecord>(endpoint(action) + '&id=' + encodeURIComponent(record.id), {
        method:'POST', headers:{'X-EForm-Request':'finance'}, body
      });
      if (this.review?.id === updated.id) this.review = updated;
      this.records.update(rows => rows.map(row => row.id === updated.id ? updated : row));
      this.returnFormOpen = false;
      this.trackingCopyNotice.set('');
      this.financeNotice.set(action === 'return' ? 'บันทึกส่งกลับแล้ว คัดลอกลิงก์แก้ไขเพื่อส่งให้ผู้ยื่น' :
        approving ? 'บันทึกอนุมัติแล้ว ผู้ยืมถูกล็อกการยื่นคำขอใหม่' : 'บันทึกชำระครบและปลดสิทธิ์แล้ว');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        this.authenticated.set(false);
        this.review = undefined;
        this.returnFormOpen = false;
        this.records.set([]);
      }
      this.fail(e);
    } finally { this.busy.set(false); }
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
    this.proofErrors = {};
    this.serverIssue = undefined;
    this.error.set('');
  }
  update(id:string, event:Event) {
    if (this.serverIssue?.field === id) this.serverIssue = undefined;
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
  pick(index:number, event:Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    delete this.proofErrors[index];
    if (!file) { this.uploads[index] = undefined; return; }
    const knownType = file.type && file.type !== 'application/octet-stream';
    if (file.size <= 0 || file.size > maxProofBytes) this.proofErrors[index] = 'ไฟล์ต้องมีขนาดมากกว่า 0 และไม่เกิน 5 MB';
    else if (knownType ? !proofTypes.includes(file.type) : !/\.(pdf|jpe?g|png)$/i.test(file.name)) this.proofErrors[index] = 'กรุณาเลือกไฟล์ PDF, JPG หรือ PNG';
    if (this.proofErrors[index]) { this.uploads[index] = undefined; input.value = ''; }
    else this.uploads[index] = file;
  }
  useSavedProof(index:number) {
    this.uploads[index] = undefined;
    delete this.proofErrors[index];
    const input = document.getElementById('proof'+index) as HTMLInputElement | null;
    if (input) input.value = '';
  }
  updateDateText(event:Event) {
    if (this.serverIssue?.field === 'use_by_date') this.serverIssue = undefined;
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
    if (this.serverIssue?.field === 'use_by_date') this.serverIssue = undefined;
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
  submissionIssues():FormIssue[] {
    const issues:FormIssue[] = [];
    const rule = this.selectedRule;
    if (!rule) issues.push({field:'kind',message:'เลือกประเภทคำขอ'});
    for (const [field,label] of Object.entries(requiredFields)) {
      const value = this.inputValue(field).trim();
      if (!value) {
        const message = field === 'use_by_date' && this.useByDateText.trim()
          ? 'แก้วันที่ใช้เงินให้เป็น วัน/เดือน/ปี ที่ถูกต้อง' : 'กรอก'+label;
        issues.push({field,message});
      } else if (field === 'use_by_date' && value < this.minDate() && value !== this.correction()?.data['use_by_date']) {
        issues.push({field,message:'เลือกวันที่ใช้เงินตั้งแต่ '+this.displayDate(this.minDate())+' เป็นต้นไป'});
      } else if (field === 'loan_amount' && (!loanAmountWords(value) || !/[1-9]/.test(value))) {
        issues.push({field,message:'กรอกจำนวนเงินที่ขอยืมเป็นตัวเลขมากกว่า 0'});
      }
    }
    for (const field of this.calculation.invalidFields) {
      const label = this.pages()[1]?.find(item => item.id === field)?.label || 'จำนวนเงิน';
      const group = this.expenseGroupByField().get(field);
      const expense = group && rule?.expenses[group];
      issues.push({field,message:'ตรวจช่อง '+label.replace(/^.*?:\s*/, '')+(expense ? ' ในรายการ'+expense : '')});
    }
    rule?.files.forEach((name,index) => {
      if (!this.hasProof(index)) issues.push({field:'proof'+index,message:(this.proofErrors[index] ? 'ตรวจสอบไฟล์ ' : 'แนบ ')+name});
    });
    if (this.serverIssue && !issues.some(item => item.field === this.serverIssue?.field)) issues.push(this.serverIssue);
    return issues;
  }
  goToField(field:string) {
    const escaped = CSS.escape(field);
    const control = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-eform-field="${escaped}"] :is(select,input), input[id="${escaped}"]`);
    if (!control) return;
    const paper = control.closest<HTMLElement>('[data-paper-source]');
    if (paper && window.matchMedia('(max-width:825.98px)').matches) this.expandedPapers.add(Number(paper.dataset['paperSource']));
    control.focus({preventScroll:true});
    requestAnimationFrame(() => control.scrollIntoView({block:'center',inline:'center'}));
  }
  async submit(event:Event) {
    event.preventDefault();
    if (this.busy() || this.locked) return;
    this.error.set('');
    this.serverIssue = undefined;
    this.checkedSubmission = true;
    const rule = this.selectedRule;
    if (!rule || this.submissionIssues().length) {
      window.scrollTo({top:0,behavior:'smooth'});
      return;
    }
    this.busy.set(true);
    const token = this.revising ? location.hash.slice(1) : '';
    try {
      const body = new FormData();
      body.set('kind', this.kind);
      body.set('data', JSON.stringify(this.values));
      if (this.revising) body.set('token', token);
      rule.files.forEach((_,i) => {
        const file = this.uploads[i];
        if (file) body.set('proof' + i,file);
      });
      const result = await readJson<{id:string;date:string;data:Record<string,string>;trackingToken?:string}>(endpoint(this.revising ? 'revise' : 'submit'), {method:'POST',body});
      if (this.revising && token !== location.hash.slice(1)) return;
      this.values = result.data;
      this.documentDate.set(result.date);
      if (result.trackingToken) this.trackingUrl.set(requestLink('track',result.trackingToken));
      this.receipt.set(result.id);
      requestAnimationFrame(() => document.getElementById('submission-receipt')?.focus());
    } catch (e) {
      if (this.revising && token !== location.hash.slice(1)) return;
      if (e instanceof ApiError && e.field) {
        const proof = /^proof(\d+)$/.exec(e.field);
        if (proof) {
          const index = Number(proof[1]);
          this.uploads[index] = undefined;
          this.proofErrors[index] = e.message;
          const input = document.getElementById(e.field) as HTMLInputElement | null;
          if (input) input.value = '';
        } else this.serverIssue = {field:e.field,message:e.message};
      } else this.fail(e);
      window.scrollTo({top:0,behavior:'smooth'});
    }
    finally { this.busy.set(false); }
  }
  async exportRequests() {
    const records = this.exportableRecords();
    if (this.exporting() || !records.length) return;
    this.exporting.set(true);
    this.error.set('');
    try {
      const {default:writeXlsxFile} = await import('write-excel-file/universal-single-thread');
      const headers = ['เลขอ้างอิง','ชื่อผู้ยืม','ประเภทคำขอ','สถานะ','ยอดเงินที่ขอยืม (บาท)','วันที่ยื่น (พ.ศ.)','วันที่อนุมัติ (พ.ศ.)','วันที่ชำระครบ (พ.ศ.)'];
      const heading = headers.map(value => ({value, fontWeight:'bold' as const, textColor:'#FFFFFF', backgroundColor:'#172F4D'}));
      const rows = records.map(record => {
        const amountText = (record.data['loan_amount'] || '').trim();
        const amount = Number(amountText.replace(/,/g,''));
        const amountCell = !amountText ? null : Number.isFinite(amount) ? {value:amount,format:'#,##0.00'} : amountText;
        return [record.id, record.data['borrower_name'] || '', this.kindLabel(record.kind), this.loanLabel(record), amountCell,
          ...this.loanHistoryDates(record).map(({date}) => date ? this.displayDate(date) : null)];
      });
      const content = await writeXlsxFile([heading,...rows], {
        sheet:'รายการคำขอยืมเงิน',
        autoFilter:{from:{row:1,column:1},to:{row:rows.length+1,column:headers.length}},
        stickyRowsCount:1,
        columns:[36,32,33,32,24,20,21,23].map(width => ({width}))
      }).toBlob();
      downloadFile(content,'รายการคำขอยืมเงิน-'+this.documentDate()+'.xlsx');
    } catch {
      this.fail(new Error('ส่งออก Excel ไม่สำเร็จ กรุณาลองใหม่'));
      window.scrollTo({top:0,behavior:'smooth'});
    } finally { this.exporting.set(false); }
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
      downloadFile(new Blob([content],{type:'application/pdf'}),
        (this.review?.demo ? 'ตัวอย่าง-' : '')+'สัญญายืมเงิน-'+(this.review?.id || this.receipt()).slice(0,8)+'.pdf');
    } catch (e) { this.fail(e); window.scrollTo({top:0,behavior:'smooth'}); }
    finally { this.busy.set(false); }
  }
}

bootstrapApplication(App).catch(console.error);
