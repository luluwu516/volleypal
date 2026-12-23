/**
 * VolleyPal — one-shot Apps Script to create the registration Google Form
 * and wire up the onFormSubmit trigger that POSTs each submission to the
 * VolleyPal /api/form-webhook endpoint.
 *
 * One-time setup:
 *   1. Open https://script.google.com → New project
 *   2. Paste this whole file as Code.gs
 *   3. File → Project properties → Script properties, add:
 *        SUPABASE_WEBHOOK_URL = https://<your-app>.vercel.app/api/form-webhook
 *        SHARED_SECRET        = (same value as FORM_WEBHOOK_SHARED_SECRET in Vercel)
 *        TOURNAMENT_ID        = <uuid of the current tournament row in Supabase>
 *   4. Save the project (give it a name like "VolleyPal Form")
 *   5. Select function: createVolleyPalForm → Run
 *      (will prompt for permissions on first run — approve)
 *   6. After it finishes, check the execution log for:
 *        - Public form URL (give this to participants)
 *        - Edit URL (for organizers to tweak the form)
 *        - Responses sheet URL (Supabase is master, but Sheets is the backup)
 *
 * The onFormSubmit trigger is installed automatically. To re-create the
 * form later (e.g. for next year's tournament), bump FORM_TITLE and re-run
 * createVolleyPalForm; it will produce a NEW form (the old one stays).
 */

var FORM_TITLE = '2026 南加雙11星座盃 報名表';
var FORM_DESCRIPTION =
  '請填寫以下基本資料以完成報名。盃賽詳情請看競賽規章\n' +
  '⚠ 生日將用於星座分隊，請務必正確填寫。';

function createVolleyPalForm() {
  var props = PropertiesService.getScriptProperties();
  var required = ['SUPABASE_WEBHOOK_URL', 'SHARED_SECRET', 'TOURNAMENT_ID'];
  for (var i = 0; i < required.length; i++) {
    if (!props.getProperty(required[i])) {
      throw new Error(
        'Missing Script property: ' + required[i] +
        '. Set it via File → Project properties → Script properties before running.'
      );
    }
  }

  var form = FormApp.create(FORM_TITLE);
  form.setDescription(FORM_DESCRIPTION)
      .setCollectEmail(false)            // we ask for email explicitly so it's in responses
      .setLimitOneResponsePerUser(false) // multiple devices OK, dedup happens server-side by email
      .setAllowResponseEdits(true)
      .setShowLinkToRespondAgain(false);

  // 姓名 — the passport / legal name, used as the waiver-match fallback
  // and shown to admin in the details popover. Nickname goes in the next
  // question.
  form.addTextItem()
      .setTitle('姓名 / Legal Name')
      .setHelpText('請填寫護照上的英文拼音（例：Wang Xiaoming），或中文全名。此欄用於對照 waiver 表單。')
      .setRequired(true);

  // Preferred name — optional day-to-day nickname. Falls back to 姓名 when
  // blank via displayName() on the app side.
  form.addTextItem()
      .setTitle('暱稱 / Preferred Name')
      .setHelpText('日常稱呼，例：Alex。留空則顯示上方姓名。')
      .setRequired(false);

  // Email (used as dedup key in /api/form-webhook)
  var emailRegex = '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$';
  form.addTextItem()
      .setTitle('Email')
      .setRequired(true)
      .setValidation(
        FormApp.createTextValidation()
          .setHelpText('請輸入有效的 email 地址')
          .requireTextMatchesPattern(emailRegex)
          .build()
      );

  // 電話 (optional)
  form.addTextItem()
      .setTitle('電話')
      .setHelpText('比賽當天緊急聯絡用，選填')
      .setRequired(false);

  // 生日 (date)
  form.addDateItem()
      .setTitle('生日')
      .setHelpText('用於星座分隊，年份請填正確')
      .setIncludesYear(true)
      .setRequired(true);

  // 性別
  form.addMultipleChoiceItem()
      .setTitle('性別')
      .setChoiceValues(['男', '女'])
      .setRequired(true);

  // 性別
  form.addMultipleChoiceItem()
      .setTitle('國籍 (非台灣人僅接受前十位報名成功者)')
      .setChoiceValues(['台灣', '非台灣'])
      .setRequired(true);

  // 場上位置
  form.addListItem()
      .setTitle('場上位置')
      .setHelpText('希望每個隊伍盡量都有一位舉球員')
      .setChoiceValues([
        '舉球員 (Setter)',
        '非舉球員 (Non-setter)',
      ])
      .setRequired(true);

  // 社交軟體聯絡方式
  form.addTextItem()
      .setTitle('Facebook')
      .setHelpText('將用於賽事通知與聯絡')
      .setRequired(true);

  // 聚餐意願
  form.addMultipleChoiceItem()
      .setTitle('聚餐意願')
      .setChoiceValues(['參加', '不參加'])
      .setRequired(true);

  // Install the onFormSubmit trigger so submissions push to Vercel
  removeExistingFormTriggers_(form);
  ScriptApp.newTrigger('onFormSubmit')
    .forForm(form)
    .onFormSubmit()
    .create();

  // Optional: create a linked responses spreadsheet (backup view for organizers)
  var ssName = FORM_TITLE + ' — 回應';
  var ss = SpreadsheetApp.create(ssName);
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  // Save the spreadsheet ID so the error logger can openById() — the trigger
  // runs in a standalone script context where getActiveSpreadsheet() is null.
  props.setProperty('RESPONSES_SHEET_ID', ss.getId());

  Logger.log('=== VolleyPal form created ===');
  Logger.log('Public URL (share with participants):');
  Logger.log('  ' + form.getPublishedUrl());
  Logger.log('Short URL: ' + form.shortenFormUrl(form.getPublishedUrl()));
  Logger.log('Edit URL (organizers):');
  Logger.log('  ' + form.getEditUrl());
  Logger.log('Responses spreadsheet:');
  Logger.log('  ' + ss.getUrl());
  Logger.log('onFormSubmit trigger installed and pointing at ' +
             props.getProperty('SUPABASE_WEBHOOK_URL'));
}

function removeExistingFormTriggers_(form) {
  // Only remove onFormSubmit triggers pointing at THIS form. Wiping every
  // form-submit trigger in the project would break sibling scripts that also
  // POST to the webhook (e.g. the waiver form). form.getId() must match.
  var formId = form.getId();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    var t = triggers[i];
    if (
      t.getHandlerFunction() === 'onFormSubmit' &&
      t.getTriggerSourceId() === formId
    ) {
      ScriptApp.deleteTrigger(t);
    }
  }
}

/**
 * Receives every form submission and POSTs it to the VolleyPal webhook.
 * Same handler as google-apps-script/onFormSubmit.gs — kept here so this
 * file is self-contained.
 */
function onFormSubmit(e) {
  if (!e) {
    throw new Error(
      'onFormSubmit must be invoked by a form-submit trigger, not Run-in-editor. ' +
      'Submit the live form once, or run `testOnFormSubmit` for a mocked call.'
    );
  }
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SUPABASE_WEBHOOK_URL');
  var secret = props.getProperty('SHARED_SECRET');
  var tournamentId = props.getProperty('TOURNAMENT_ID');
  if (!url || !secret || !tournamentId) {
    throw new Error('Missing script properties');
  }

  var responses = extractResponses_(e);
  if (Object.keys(responses).length === 0) {
    Logger.log('onFormSubmit got empty responses; event keys: ' +
               Object.keys(e).join(','));
  }
  var payload = {
    tournament_id: tournamentId,
    submitted_at: responseTimestamp_(e),
    form_response_id: responseId_(e),
    form_type: 'registration',
    responses: responses
  };

  var options = {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + secret },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  var lastErr = null;
  for (var attempt = 0; attempt < 3; attempt++) {
    var code = 0;
    try {
      var res = UrlFetchApp.fetch(url, options);
      code = res.getResponseCode();
      if (code >= 200 && code < 300) return;
      lastErr = 'HTTP ' + code + ': ' + res.getContentText();
    } catch (err) {
      lastErr = String(err);
    }
    // 401 = SHARED_SECRET doesn't match the server's: retrying can't help.
    if (code === 401) break;
    if (attempt < 2) Utilities.sleep(1000 * (attempt + 1));
  }
  // Always log to Executions first so the error is visible even if the
  // spreadsheet write below fails.
  Logger.log('form-webhook failed: ' + lastErr);
  Logger.log('payload was: ' + JSON.stringify(payload));
  logError_(payload, lastErr);
  // Fail the execution, so Google emails the trigger's owner (see README:
  // failure notifications). Returning quietly left a broken trigger
  // unnoticed for weeks in 2026. The response is still in the Sheet;
  // reconciliation finds it.
  throw new Error('VolleyPal webhook failed: ' + lastErr);
}

/**
 * Manual smoke test — runs onFormSubmit with a fake event so you can verify
 * webhook connectivity without filling out the real form.
 * Select this function in the editor and click Run.
 * Check the execution log + your Supabase `registrations` table afterwards.
 */
function testOnFormSubmit() {
  // Fixed email is the shared test key across all four scripts. Running
  // this + a waiver-side testOnFormSubmit in the same tournament produces a
  // fully-waitlisted "測試球員" that admin can then confirm to full active.
  // To reset the test lane between runs, delete this row from Supabase.
  var fakeEvent = {
    namedValues: {
      '姓名 / Legal Name':  ['Wang Xiaoming'],
      '暱稱 / Preferred Name': ['Alex'],
      'Email':               ['test-player@example.com'],
      '電話':                ['0900000000'],
      '生日':                ['1990/06/15'],
      '性別':                ['女'],
      '國籍':                ['台灣'],
      '場上位置':            ['舉球員 (Setter)'],
      'Facebook':            ['fb.com/test'],
      '聚餐意願':            ['參加']
    }
  };
  onFormSubmit(fakeEvent);
  Logger.log('testOnFormSubmit done — check Supabase `registrations` table (email=test-player@example.com).');
}

function logError_(payload, message) {
  try {
    var ss = getResponsesSheet_();
    if (!ss) {
      Logger.log('logError_: no spreadsheet available; see Executions log above');
      return;
    }
    var sheet = ss.getSheetByName('_errors') || ss.insertSheet('_errors');
    sheet.appendRow([new Date(), message, JSON.stringify(payload)]);
  } catch (e) {
    Logger.log('error logging failed: ' + e);
  }
}

/**
 * Returns a {key: [value]} map of form responses.
 *
 * Form triggers (`forForm().onFormSubmit()`) deliver `e.response`
 * (FormResponse). Spreadsheet triggers deliver `e.namedValues`. Support both
 * so the script works no matter how the trigger was installed.
 */
function extractResponses_(e) {
  if (e.namedValues) return e.namedValues;
  if (e.response && typeof e.response.getItemResponses === 'function') {
    var out = {};
    var itemResponses = e.response.getItemResponses();
    for (var i = 0; i < itemResponses.length; i++) {
      var ir = itemResponses[i];
      var title = ir.getItem().getTitle();
      var resp = ir.getResponse();
      out[title] = Array.isArray(resp) ? resp.map(String) : [String(resp)];
    }
    return out;
  }
  return {};
}

function getResponsesSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  var id = PropertiesService.getScriptProperties().getProperty(
    'RESPONSES_SHEET_ID',
  );
  if (id) {
    try {
      return SpreadsheetApp.openById(id);
    } catch (e) {
      Logger.log('openById failed: ' + e);
    }
  }
  return null;
}

// This response's key: Google's response ID + ':' + its submission time in
// ms. The webhook stores every submission once per key, so the retry loop
// above can never create duplicates. The time is part of it because an
// edited response keeps its ID: with the ID alone, an edit would look like
// a retry and be dropped. Null for the mocked testOnFormSubmit event.
function responseId_(e) {
  if (e && e.response && typeof e.response.getId === 'function') {
    return e.response.getId() + ':' + e.response.getTimestamp().getTime();
  }
  return null;
}

// When the respondent actually submitted, per Google. Falls back to now for
// the mocked test event. Waivers record this as the signing time, so it
// shouldn't drift with retries.
function responseTimestamp_(e) {
  if (e && e.response && typeof e.response.getTimestamp === 'function') {
    return e.response.getTimestamp().toISOString();
  }
  return new Date().toISOString();
}
