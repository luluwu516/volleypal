/**
 * VolleyPal — individual registration form (報名方式 = 個人報名).
 *
 * Creates the Google Form and installs the onFormSubmit trigger that POSTs
 * each submission to /api/form-webhook with form_type "registration".
 *
 * Nothing about a particular tournament is written in this file: the title
 * and the description (rules, venue, fees, how many non-Taiwanese players
 * are accepted) come from Script Properties, so the same file serves every
 * tournament.
 *
 * Question titles are what the server reads (lib/forms/parse.ts matches
 * keywords in them) — keep 姓名 / 暱稱 / Email / 電話 / 生日 / 性別 / 國籍 /
 * 場上位置 / MBTI / 血型 in the titles if you edit the form by hand.
 * 技術自評 isn't read by the server: organizers see it in the response sheet
 * and turn it into the 1–10 rating on /admin/teams.
 *
 * Setup:
 *   1. https://script.google.com → New project, paste this whole file.
 *   2. Project Settings → Script properties:
 *        SUPABASE_WEBHOOK_URL = https://<your-app>.vercel.app/api/form-webhook
 *        SHARED_SECRET        = (= FORM_WEBHOOK_SHARED_SECRET in Vercel)
 *        FORM_TITLE           = e.g. 2027 XX 盃 報名表
 *        FORM_DESCRIPTION     = (optional) rules, fees, deadline, foreign quota…
 *        TOURNAMENT_ID        = (optional, logged only; the server always
 *                               uses its own tournament)
 *   3. Select createVolleyPalForm → Run, approve the permissions.
 *   4. The Execution log prints the form URL, the edit URL and the response
 *      sheet URL.
 *   5. Optional: run testOnFormSubmit to POST a fake player, then check the
 *      候補 tab on /admin/teams.
 */

var EMAIL_PATTERN = '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$';
var MBTI_CHOICES = [
  'INTJ', 'INTP', 'ENTJ', 'ENTP',
  'INFJ', 'INFP', 'ENFJ', 'ENFP',
  'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ',
  'ISTP', 'ISFP', 'ESTP', 'ESFP',
  '不知道'
];

function createVolleyPalForm() {
  var props = PropertiesService.getScriptProperties();
  var required = ['SUPABASE_WEBHOOK_URL', 'SHARED_SECRET', 'FORM_TITLE'];
  for (var i = 0; i < required.length; i++) {
    if (!props.getProperty(required[i])) {
      throw new Error(
        'Missing Script property: ' + required[i] +
        '. Set it in Project Settings → Script properties before running.'
      );
    }
  }
  var title = props.getProperty('FORM_TITLE');
  var description = props.getProperty('FORM_DESCRIPTION') || '';

  var form = FormApp.create(title);
  form.setDescription(
        (description ? description + '\n\n' : '') +
        '生日、MBTI、血型只用來分隊，都是選填。'
      )
      .setCollectEmail(false)            // we ask for email explicitly so it's in responses
      .setLimitOneResponsePerUser(false) // multiple devices OK, dedup happens server-side by email
      .setAllowResponseEdits(true)
      .setShowLinkToRespondAgain(false);

  // 姓名 — the legal name, the waiver-match fallback and what admins see in
  // the details popover. Nickname is the next question.
  form.addTextItem()
      .setTitle('姓名 / Legal Name')
      .setHelpText('請填和 waiver 上相同的名字：護照上的英文拼音（例：Wang Xiaoming）或中文全名。')
      .setRequired(true);

  form.addTextItem()
      .setTitle('暱稱 / Preferred Name')
      .setHelpText('日常稱呼，例：Alex。留空則顯示上方姓名。')
      .setRequired(false);

  // Email: the dedup key, and how waivers are matched to players.
  form.addTextItem()
      .setTitle('Email')
      .setHelpText('waiver 請用同一個 email 填寫。')
      .setRequired(true)
      .setValidation(
        FormApp.createTextValidation()
          .setHelpText('請輸入有效的 email 地址')
          .requireTextMatchesPattern(EMAIL_PATTERN)
          .build()
      );

  form.addTextItem()
      .setTitle('電話')
      .setHelpText('比賽當天緊急聯絡用，選填')
      .setRequired(false);

  form.addMultipleChoiceItem()
      .setTitle('性別')
      .setChoiceValues(['男', '女'])
      .setRequired(true);

  // The server counts anything with 非台 as non-Taiwanese; keep the choices.
  form.addMultipleChoiceItem()
      .setTitle('國籍')
      .setChoiceValues(['台灣', '非台灣'])
      .setRequired(true);

  form.addListItem()
      .setTitle('場上位置')
      .setHelpText('希望每個隊伍盡量都有一位舉球員')
      .setChoiceValues(['舉球員 (Setter)', '非舉球員 (Non-setter)'])
      .setRequired(true);

  form.addMultipleChoiceItem()
      .setTitle('技術自評')
      .setHelpText('依自己的程度選，S 最高、D 最低。主辦會參考它平均分隊。')
      .setChoiceValues(['S', 'A', 'B', 'C', 'D'])
      .setRequired(true);

  // Optional: only the zodiac / 生肖, MBTI and blood-type ways of building
  // teams use them; a player without one is placed last and noted.
  form.addDateItem()
      .setTitle('生日')
      .setHelpText('選填，用於星座或生肖分隊，年份請填正確')
      .setIncludesYear(true)
      .setRequired(false);

  form.addListItem()
      .setTitle('MBTI')
      .setHelpText('選填，用於 MBTI 分隊')
      .setChoiceValues(MBTI_CHOICES)
      .setRequired(false);

  form.addMultipleChoiceItem()
      .setTitle('血型')
      .setHelpText('選填，用於血型分隊')
      .setChoiceValues(['A', 'B', 'O', 'AB', '不知道'])
      .setRequired(false);

  removeExistingFormTriggers_(form);
  ScriptApp.newTrigger('onFormSubmit').forForm(form).onFormSubmit().create();

  // The response sheet is what the organizer reconciles against.
  var ss = SpreadsheetApp.create(title + ' — 回應');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  // Saved so the error logger can openById() — the trigger runs in a
  // standalone script context where getActiveSpreadsheet() is null.
  props.setProperty('RESPONSES_SHEET_ID', ss.getId());

  Logger.log('=== VolleyPal registration form created ===');
  Logger.log('Public URL: ' + form.getPublishedUrl());
  Logger.log('Edit URL:   ' + form.getEditUrl());
  Logger.log('Sheet URL:  ' + ss.getUrl());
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
  if (!url || !secret) {
    throw new Error('Missing script properties');
  }

  var responses = extractResponses_(e);
  if (Object.keys(responses).length === 0) {
    Logger.log('onFormSubmit got empty responses; event keys: ' +
               Object.keys(e).join(','));
  }
  var payload = {
    // Optional and unused by the server (it has one tournament); logged only.
    tournament_id: props.getProperty('TOURNAMENT_ID'),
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
      '姓名 / Legal Name':     ['Wang Xiaoming'],
      '暱稱 / Preferred Name': ['Alex'],
      'Email':                 ['test-player@example.com'],
      '電話':                  ['0900000000'],
      '性別':                  ['女'],
      '國籍':                  ['台灣'],
      '場上位置':              ['舉球員 (Setter)'],
      '技術自評':              ['B'],
      '生日':                  ['1990-06-15'],
      'MBTI':                  ['INFP'],
      '血型':                  ['O']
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
