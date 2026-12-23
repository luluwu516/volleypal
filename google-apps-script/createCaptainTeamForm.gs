/**
 * VolleyPal — team registration form (隊長代報整隊, D7).
 *
 * For a tournament whose 報名方式 is 隊伍報名. The captain fills ONE form for
 * the whole team; each submission is ONE POST to /api/form-webhook with
 * form_type "team_registration". The server creates the team, every member's
 * registration and the team memberships in one transaction — all or nothing.
 *
 * What the form asks (question titles are what the server reads — keep the
 * 隊長 / 隊員 N prefixes if you edit the form by hand):
 *   隊伍名稱
 *   隊長姓名 / 隊長 Email / 隊長電話 / 隊長性別 / 隊長國籍
 *   隊員 N 姓名 / 隊員 N Email / 隊員 N 性別 / 隊員 N 國籍   (N = 2 … MAX_PLAYERS)
 *
 * The captain counts as a member. Every member needs a name and an email —
 * waivers are matched to players by email, and the email is how the server
 * notices a player already registered on another team. Member slots are
 * optional on the form (rosters vary); the server checks the roster size
 * against the 每隊人數 bounds in VolleyPal's settings.
 *
 * Nothing about a particular tournament is written in this file: the title,
 * the description (rules, venue, fees) and the slot count come from Script
 * Properties, so the same file serves every tournament.
 *
 * Setup:
 *   1. https://script.google.com → New project, paste this whole file.
 *   2. Project Settings → Script properties:
 *        SUPABASE_WEBHOOK_URL = https://<your-app>.vercel.app/api/form-webhook
 *        SHARED_SECRET        = (= FORM_WEBHOOK_SHARED_SECRET in Vercel)
 *        TOURNAMENT_ID        = <the tournament's UUID> (logged only; the
 *                               server always uses its own tournament)
 *        FORM_TITLE           = e.g. 2027 XX 盃 隊伍報名表
 *        FORM_DESCRIPTION     = (optional) rules, fees, deadline…
 *        MAX_PLAYERS          = slots incl. the captain; set it to the
 *                               每隊人數上限 in VolleyPal settings (default 12)
 *   3. Select createCaptainTeamForm → Run, approve the permissions.
 *   4. The Execution log prints the form URL to give captains.
 *   5. Optional: run testOnFormSubmit to POST a fake team, then check
 *      /admin/teams (or delete it from the database afterwards).
 */

var DEFAULT_MAX_PLAYERS = 12;
var EMAIL_PATTERN = '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$';

function createCaptainTeamForm() {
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
  var maxPlayers = maxPlayers_();

  var form = FormApp.create(title);
  form.setDescription(
        (description ? description + '\n\n' : '') +
        '由隊長代表整隊填寫，隊長也算一位隊員。每位隊員都要填 email，用來配對 waiver。'
      )
      .setCollectEmail(false)
      .setLimitOneResponsePerUser(false)
      // Edits would arrive as a second submission; the server lists those as
      // 同一隊重複送出 for the organizer to apply, so they're allowed.
      .setAllowResponseEdits(true)
      .setShowLinkToRespondAgain(false);

  form.addTextItem().setTitle('隊伍名稱').setRequired(true);

  form.addSectionHeaderItem()
      .setTitle('隊長')
      .setHelpText('主辦會用這些資料聯絡整隊。');
  addMember_(form, '隊長', true);
  form.addTextItem().setTitle('隊長電話').setRequired(true);

  for (var n = 2; n <= maxPlayers; n++) {
    form.addSectionHeaderItem()
        .setTitle('隊員 ' + n)
        .setHelpText(n === 2 ? '沒有這麼多人的話，多的欄位留白即可。' : '');
    addMember_(form, '隊員 ' + n, false);
  }

  removeExistingFormTriggers_(form);
  ScriptApp.newTrigger('onFormSubmit').forForm(form).onFormSubmit().create();

  // The response sheet is what the organizer reconciles against (D9).
  var ss = SpreadsheetApp.create(title + ' — 回應');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  props.setProperty('RESPONSES_SHEET_ID', ss.getId());

  Logger.log('=== Team registration form created ===');
  Logger.log('Member slots (incl. captain): ' + maxPlayers);
  Logger.log('Public URL: ' + form.getPublishedUrl());
  Logger.log('Edit URL:   ' + form.getEditUrl());
  Logger.log('Sheet URL:  ' + ss.getUrl());
}

/**
 * 姓名 / Email / 性別 / 國籍 for one slot. Only the captain's are required.
 * Titles read 「隊長姓名」 and 「隊員 2 姓名」; the server accepts either spacing.
 */
function addMember_(form, prefix, required) {
  var sep = prefix === '隊長' ? '' : ' ';
  form.addTextItem().setTitle(prefix + sep + '姓名').setRequired(required);
  form.addTextItem()
      .setTitle(prefix + ' Email')
      .setRequired(required)
      .setValidation(
        FormApp.createTextValidation()
          .setHelpText('請輸入有效的 email')
          .requireTextMatchesPattern(EMAIL_PATTERN)
          .build()
      );
  form.addMultipleChoiceItem()
      .setTitle(prefix + sep + '性別')
      .setChoiceValues(['男', '女'])
      .setRequired(required);
  form.addMultipleChoiceItem()
      .setTitle(prefix + sep + '國籍')
      .setChoiceValues(['台灣', '非台灣'])
      .setRequired(required);
}

function maxPlayers_() {
  var raw = PropertiesService.getScriptProperties().getProperty('MAX_PLAYERS');
  var n = parseInt(raw, 10);
  return n >= 1 && n <= 30 ? n : DEFAULT_MAX_PLAYERS;
}

function removeExistingFormTriggers_(form) {
  // Only triggers pointing at THIS form: wiping every form-submit trigger in
  // the project would break sibling scripts (e.g. the waiver form).
  var formId = form.getId();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    var t = triggers[i];
    if (t.getHandlerFunction() === 'onFormSubmit' && t.getTriggerSourceId() === formId) {
      ScriptApp.deleteTrigger(t);
    }
  }
}

/**
 * One POST per submission, the whole response map as-is. The server stores
 * it before doing anything else (D21), so even a submission it can't apply
 * is kept and shows up in 待處理表單.
 */
function onFormSubmit(e) {
  if (!e) {
    throw new Error(
      'onFormSubmit must be invoked by a form-submit trigger, not Run-in-editor. ' +
      'Submit the live form once, or run testOnFormSubmit for a mocked call.'
    );
  }
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SUPABASE_WEBHOOK_URL');
  var secret = props.getProperty('SHARED_SECRET');
  if (!url || !secret) throw new Error('Missing script properties');

  var payload = {
    tournament_id: props.getProperty('TOURNAMENT_ID'),
    submitted_at: responseTimestamp_(e),
    // Lets the server recognise our own retries of the same response, and
    // tell an edited response from a retry (see responseId_).
    form_response_id: responseId_(e),
    form_type: 'team_registration',
    responses: extractResponses_(e)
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
  Logger.log('form-webhook failed: ' + lastErr);
  Logger.log('payload was: ' + JSON.stringify(payload));
  // Fail the execution, so Google emails the trigger's owner (see README:
  // failure notifications). Returning quietly left a broken trigger
  // unnoticed for weeks in 2026. The response is still in the Sheet;
  // reconciliation finds it.
  throw new Error('VolleyPal webhook failed: ' + lastErr);
}

/**
 * Fake team of three — POSTs like a real submission. The team name and
 * emails carry a timestamp, so each run makes a new team rather than a
 * 同一隊重複送出.
 */
function testOnFormSubmit() {
  var stamp = Date.now();
  onFormSubmit({
    namedValues: {
      '隊伍名稱':       ['測試隊 ' + stamp],
      '隊長姓名':       ['測試隊長'],
      '隊長 Email':     ['captain+' + stamp + '@example.com'],
      '隊長電話':       ['0900000000'],
      '隊長性別':       ['男'],
      '隊長國籍':       ['台灣'],
      '隊員 2 姓名':    ['測試隊員二'],
      '隊員 2 Email':   ['player2+' + stamp + '@example.com'],
      '隊員 2 性別':    ['女'],
      '隊員 2 國籍':    ['非台灣'],
      '隊員 3 姓名':    ['測試隊員三'],
      '隊員 3 Email':   ['player3+' + stamp + '@example.com'],
      '隊員 3 性別':    ['男'],
      '隊員 3 國籍':    ['台灣']
    }
  });
  Logger.log('testOnFormSubmit done — check /admin/teams.');
}

// Google's response ID + ':' + its submission time in ms. An edited
// response keeps its ID, so the time is what makes an edit a new
// submission rather than a retry the server drops. Null for the mocked event.
function responseId_(e) {
  if (e && e.response && typeof e.response.getId === 'function') {
    return e.response.getId() + ':' + e.response.getTimestamp().getTime();
  }
  return null;
}

// When the captain actually submitted, per Google; now for the mocked event.
function responseTimestamp_(e) {
  if (e && e.response && typeof e.response.getTimestamp === 'function') {
    return e.response.getTimestamp().toISOString();
  }
  return new Date().toISOString();
}

/** {title: [answer]} from either a form trigger or a spreadsheet trigger. */
function extractResponses_(e) {
  if (e.namedValues) return e.namedValues;
  if (e.response && typeof e.response.getItemResponses === 'function') {
    var out = {};
    var itemResponses = e.response.getItemResponses();
    for (var i = 0; i < itemResponses.length; i++) {
      var ir = itemResponses[i];
      var resp = ir.getResponse();
      out[ir.getItem().getTitle()] = Array.isArray(resp) ? resp.map(String) : [String(resp)];
    }
    return out;
  }
  return {};
}
