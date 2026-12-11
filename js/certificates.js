import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm";

const endpoint = "https://ztkkyygcmwhnhiviatvc.supabase.co";
const db = createClient(endpoint, "sb_publishable_AFy-s97Qoc5BZ1ut1Y16rQ_ESgyF17y", { auth: { storageKey: "mav-certificates-session" } });
const fields = Object.fromEntries([...document.querySelectorAll("[id]")].map(element => [element.id, element]));
const courses = window.CERT_CONFIG.courses;
for (const course of courses) {
  fields.course.add(new Option(course.label, course.id));
  fields.filterCourse.add(new Option(course.label, course.id));
}
let draft, previewUrl, member, page = 0, requestNumber = 0, formVersion = 0;
const pageSize = 25;
const status = message => { fields.status.textContent = message; };
const fail = error => {
  console.error(error);
  status("Não foi possível concluir o pedido. Tenta novamente.");
};
function clearDraft() {
  draft = null;
  fields.review.hidden = true;
  fields.preview.removeAttribute("src");
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
}
async function loadSession() {
  const { data: { session } } = await db.auth.getSession();
  member = null;
  if (session) {
    const { data, error } = await db.from("mav_certificate_members").select("username,can_delete").maybeSingle();
    if (error) throw error;
    member = data;
  }
  fields.workspace.hidden = !member;
  fields.logout.hidden = !member;
  fields.login.hidden = !!member;
  if (session && !member) {
    await db.auth.signOut();
    status("Esta conta não tem acesso aos certificados.");
  }
}
fields.loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const response = await fetch(endpoint + "/functions/v1/mav-certificate-login", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ username: fields.username.value.trim().toLowerCase(), password: fields.password.value })
    });
    const data = await response.json();
    if (response.status === 401 || response.status === 429) return status(data.error);
    if (!response.ok) throw new Error("Login indisponível");
    const { error } = await db.auth.setSession(data);
    if (error) throw error;
    fields.password.value = "";
    status("");
    await loadSession();
  } catch (error) { fail(error); }
  finally { button.disabled = false; }
});
fields.logout.onclick = async () => {
  try {
    const { error } = await db.auth.signOut();
    if (error) throw error;
    formVersion++;
    requestNumber++;
    clearDraft();
    fields.issueForm.reset();
    fields.results.replaceChildren();
    await loadSession();
    status("");
  } catch (error) { fail(error); }
};
fields.issueForm.addEventListener("input", () => { formVersion++; clearDraft(); });
fields.issueForm.addEventListener("submit", async event => {
  event.preventDefault();
  clearDraft();
  const version = formVersion;
  const name = fields.student.value.trim(), code = fields.code.value.trim();
  const grade = fields.grade.valueAsNumber, course = courses.find(item => item.id === fields.course.value);
  if (!/^[0-9]+$/.test(code)) return status("Introduz um número de formando válido.");
  if (!name || !course || !Number.isInteger(grade) || grade < 0 || grade > 100) return status("Verifica os campos e introduz uma nota inteira de 0 a 100.");
  const button = event.submitter;
  button.disabled = true;
  status("A preparar o PDF…");
  try {
    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
    const gold = grade >= course.rules.goldFrom;
    const variant = gold ? "ouro" : "cin";
    const key = course.id + "_" + variant;
    const { frame, canvas, number, image } = window.CERT_NUMBER_LAYOUT[key];
    const [response, artwork] = await Promise.all([
      fetch(gold ? course.templates.gold : course.templates.grey),
      fetch("templates/numeros/" + image + ".jpg")
    ]);
    if (!response.ok || !artwork.ok) throw new Error("Modelo indisponível");
    const pdf = await PDFDocument.load(await response.arrayBuffer());
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const cover = pdf.getPage(0);
    const scaleX = cover.getWidth() / canvas[0];
    const scaleY = cover.getHeight() / canvas[1];
    const [left, top, patchWidth, patchHeight] = frame;
    cover.drawImage(await pdf.embedJpg(await artwork.arrayBuffer()), {
      x: left * scaleX,
      y: cover.getHeight() - (top + patchHeight) * scaleY,
      width: patchWidth * scaleX,
      height: patchHeight * scaleY
    });
    const [numberX, numberY, numberSize] = number;
    const numberField = {
      x: numberX * scaleX,
      y: cover.getHeight() - numberY * scaleY,
      w: (canvas[0] - numberX - 600) * scaleX,
      fontSize: numberSize * scaleY,
      pageIndex: 0
    };
    for (const [layout, text, font] of [
      [course.fields.name, name, regular],
      [numberField, code, regular],
      [course.fields.grade, grade + "%", bold]
    ]) {
      const {x, y, w, fontSize, pageIndex} = layout;
      const width = font.widthOfTextAtSize(text, fontSize);
      const size = width > w ? fontSize * w / width : fontSize;
      pdf.getPage(pageIndex).drawText(text, {x,y,size,font,color:rgb(...course.style.textColorRgb)});
    }
    const bytes = await pdf.save();
    if (version !== formVersion || !member) return;
    if (bytes.length > 5242880) return status("O PDF excede o limite de 5 MB.");
    draft = { id: crypto.randomUUID(), name, code, grade, course, bytes };
    previewUrl = URL.createObjectURL(new Blob([bytes], {type:"application/pdf"}));
    fields.preview.src = previewUrl;
    fields.summary.textContent = gold ? "Modelo Ouro" : "Modelo Cinzento";
    fields.review.hidden = false;
    status("");
  } catch (error) { if (version === formVersion) fail(error); }
  finally { button.disabled = false; }
});
function download(bytes, course, name) {
  const url = URL.createObjectURL(new Blob([bytes], {type:"application/pdf"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "Certificado - " + course + " - " + name + ".pdf";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
fields.confirm.onclick = async () => {
  if (!draft || fields.confirm.disabled) return;
  const current = draft;
  fields.confirm.disabled = true;
  try {
    const { data: prior, error: priorError } = await db.from("mav_certificates").select("id").eq("student_code", current.code).eq("course", current.course.id).limit(1);
    if (priorError) throw priorError;
    if (prior.some(item => item.id !== current.id) && !window.confirm("Já existe uma emissão para este formando e módulo. Emitir outro certificado?")) return;
    if (draft !== current || !member) return;
    const hex = "\\x" + Array.from(current.bytes, byte => byte.toString(16).padStart(2,"0")).join("");
    const { error } = await db.from("mav_certificates").insert({
      id: current.id, student_name: current.name, student_code: current.code, course: current.course.id, grade: current.grade, pdf: hex
    });
    if (error && error.code !== "23505") throw error;
    if (draft !== current || !member) return;
    download(current.bytes, current.course.label, current.name);
    clearDraft();
    status("Certificado emitido e guardado no histórico.");
  } catch (error) { fail(error); }
  finally { fields.confirm.disabled = false; }
};
function showHistory(show) {
  fields.issue.hidden = show;
  fields.history.hidden = !show;
  fields.issueTab.setAttribute("aria-pressed", String(!show));
  fields.historyTab.setAttribute("aria-pressed", String(show));
  status("");
  if (show) { page = 0; refreshHistory(); }
}
fields.historyTab.onclick = () => showHistory(true);
fields.issueTab.onclick = () => showHistory(false);
fields.searchForm.onsubmit = event => { event.preventDefault(); page = 0; refreshHistory(); };
fields.previous.onclick = () => { if (page > 0) { page--; refreshHistory(); } };
fields.next.onclick = () => { page++; refreshHistory(); };
function certificateQuery(search, course) {
  let query = db.from("mav_certificates").select("id,student_name,student_code,course,grade,model,emitted_at");
  if (search) {
    const literal = search.replaceAll("\\", "\\\\").replace(/["%_]/g, character => "\\" + character);
    query = query.or('student_name.ilike."%' + literal + '%",student_code.ilike."%' + literal + '%"');
  }
  if (course) query = query.eq("course", course);
  return query.order("emitted_at", {ascending:false}).order("id");
}
async function refreshHistory() {
  const request = ++requestNumber;
  fields.previous.disabled = fields.next.disabled = true;
  const { data, error } = await certificateQuery(fields.search.value.trim(), fields.filterCourse.value).range(page * pageSize, (page + 1) * pageSize);
  if (request !== requestNumber) return;
  if (error) { fail(error); return; }
  fields.results.replaceChildren();
  for (const item of data.slice(0,pageSize)) {
    const course = courses.find(value => value.id === item.course)?.label ?? item.course;
    const row = fields.results.insertRow();
    for (const value of [item.student_name,item.student_code,course,item.grade + "%",item.model === "ouro" ? "Ouro" : "Cinzento",new Date(item.emitted_at).toLocaleDateString("pt-PT",{timeZone:"Europe/Lisbon"})]) row.insertCell().textContent = value;
    const action = document.createElement("button");
    action.textContent = "Descarregar PDF";
    const actions = row.insertCell();
    actions.append(action);
    action.onclick = async () => {
      action.disabled = true;
      try {
        const { data, error } = await db.from("mav_certificates").select("pdf").eq("id",item.id).single();
        if (error) throw error;
        if (!data.pdf.startsWith("\\x")) throw new Error("Formato de PDF inválido");
        download(Uint8Array.from(data.pdf.slice(2).match(/../g), pair => parseInt(pair,16)), course, item.student_name);
      } catch (error) { fail(error); }
      finally { action.disabled = false; }
    };
    if (member?.can_delete) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger";
      remove.textContent = "Eliminar";
      remove.setAttribute("aria-label", "Eliminar certificado de " + item.student_name + " — " + course);
      actions.append(remove);
      remove.onclick = async () => {
        if (!window.confirm("Eliminar definitivamente o certificado de " + item.student_name + " (" + course + ")? O PDF também será apagado.")) return;
        remove.disabled = true;
        try {
          const { data, error } = await db.from("mav_certificates").delete().eq("id", item.id).select("id").maybeSingle();
          if (error) throw error;
          if (!data) return status("Não foi possível eliminar o certificado.");
          if (data && fields.results.rows.length === 1 && page > 0) page--;
          await refreshHistory();
          status("Certificado eliminado.");
        } catch (error) { fail(error); }
        finally { remove.disabled = false; }
      };
    }
  }
  fields.page.textContent = data.length ? "Página " + (page + 1) : "Nenhum certificado encontrado.";
  fields.previous.disabled = page === 0;
  fields.next.disabled = data.length <= pageSize;
}
const exportButton = document.createElement("button");
exportButton.type = "button";
exportButton.textContent = "Exportar Excel";
fields.searchForm.querySelector(".actions").append(exportButton);

exportButton.onclick = async () => {
  if (!member || exportButton.disabled) return;
  const sessionMember = member;
  const search = fields.search.value.trim();
  const course = fields.filterCourse.value;
  const batchSize = 250;
  const rows = [];
  exportButton.disabled = true;
  status("A preparar o ficheiro Excel…");
  try {
    for (let offset = 0; ; offset += batchSize) {
      const { data, error } = await certificateQuery(search, course).range(offset, offset + batchSize - 1);
      if (error) throw error;
      if (member !== sessionMember) return;
      rows.push(...data);
      if (data.length < batchSize) break;
    }
    if (!rows.length) return status("Não há certificados para exportar com estes filtros.");
    const { utils, writeFile } = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs");
    if (member !== sessionMember) return;
    const dateFormat = new Intl.DateTimeFormat("pt-PT", {timeZone:"Europe/Lisbon"});
    const sheet = utils.aoa_to_sheet([
      ["Formando", "Número de formando", "Módulo", "Nota (%)", "Modelo", "Data de emissão"],
      ...rows.map(item => [
        item.student_name,
        item.student_code,
        courses.find(course => course.id === item.course)?.label ?? item.course,
        item.grade,
        item.model === "ouro" ? "Ouro" : "Cinzento",
        dateFormat.format(new Date(item.emitted_at))
      ])
    ]);
    sheet["!cols"] = [34, 22, 24, 13, 16, 20].map(wch => ({ wch }));
    sheet["!autofilter"] = { ref: sheet["!ref"] };
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, sheet, "Certificados emitidos");
    writeFile(workbook, "Certificados_Modulos_Extra.xlsx");
    status(rows.length === 1 ? "1 certificado exportado." : rows.length + " certificados exportados.");
  } catch (error) { fail(error); }
  finally { exportButton.disabled = false; }
};

loadSession().catch(fail);


