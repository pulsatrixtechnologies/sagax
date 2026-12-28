// Short activity labels. Paths, device names, system errors and the author's
// rule text are inserted verbatim after cleaning, never translated.
type Labels = {
  back: string; both: string; kept: string; update: string; roomUpdate: string; denied: string;
  ask: string; rule: string; org: string; no: string; refused: string; more: string;
};

const labels: Record<string, Labels> = {
  de: {
    roomUpdate: "Aktualisiere die App, um die Dateien vom Server abzurufen.",
    back: "Nach dem Ruhezustand wieder auf", both: "Beide Dateien behalten (Original → Kopie) auf", kept: "Auf dem Server behalten, nicht übertragen auf",
    update: "Die Dateien warten auf dem Server. Aktualisiere die App auf", denied: "Dateien warten auf dem Server. Beim nächsten Aufwachen oder nach längerer Trennung kannst du den Zugriff wieder erlauben auf",
    ask: "Dateien nach dem Ruhezustand zurückübertragen auf", rule: "Deine Regel", org: "Organisationsregel", no: "Abgelehnt", refused: "Durch Regel blockiert", more: "weitere",
  },
  es: {
    roomUpdate: "Actualiza la aplicación para recuperar los archivos del servidor.",
    back: "Archivos restaurados tras la suspensión en", both: "Se conservaron ambos archivos (original → copia) en", kept: "Archivos guardados en el servidor, sin devolver a",
    update: "Los archivos esperan en el servidor. Actualiza la aplicación en", denied: "Los archivos esperan en el servidor. Al reactivarse o tras una desconexión larga podrás volver a autorizar el acceso a",
    ask: "Devolver archivos tras la suspensión a", rule: "Tu regla", org: "Regla de la organización", no: "Rechazado", refused: "Bloqueado por la regla", more: "más",
  },
  hi: {
    roomUpdate: "सर्वर से फ़ाइलें वापस पाने के लिए ऐप अपडेट करें।",
    back: "स्लीप के बाद फ़ाइलें वापस आईं", both: "दोनों फ़ाइलें रखी गईं (मूल → कॉपी)", kept: "सर्वर पर रखी गई फ़ाइलें इस कंप्यूटर पर वापस नहीं आईं",
    update: "फ़ाइलें सर्वर पर हैं। इस कंप्यूटर पर ऐप अपडेट करें", denied: "फ़ाइलें सर्वर पर हैं। अगली बार जागने पर या लंबे डिस्कनेक्शन के बाद फिर से अनुमति दे सकते हैं",
    ask: "स्लीप के बाद इस कंप्यूटर पर फ़ाइलें वापस रखें", rule: "आपका नियम", org: "संगठन का नियम", no: "आपने मना किया", refused: "नियम ने रोका", more: "और",
  },
  ja: {
    roomUpdate: "サーバーからファイルを取得するにはアプリを更新してください。",
    back: "スリープ後に復元したファイル", both: "両方を保存（元のファイル → コピー）", kept: "復元できずサーバーに保存したファイル",
    update: "ファイルはサーバーにあります。次の端末でアプリを更新してください", denied: "ファイルはサーバーにあります。次のスリープ解除時または長時間の切断後に再び許可できます",
    ask: "スリープ後に次の端末にファイルを戻しますか", rule: "自分のルール", org: "組織のルール", no: "拒否しました", refused: "ルールで拒否", more: "件追加",
  },
  pt: {
    roomUpdate: "Atualize o aplicativo para recuperar os arquivos do servidor.",
    back: "Arquivos restaurados após a suspensão em", both: "Ambos os arquivos mantidos (original → cópia) em", kept: "Arquivos mantidos no servidor, sem retornar a",
    update: "Os arquivos aguardam no servidor. Atualize o aplicativo em", denied: "Os arquivos aguardam no servidor. Ao sair da suspensão ou após uma longa desconexão, você poderá autorizar novamente o acesso a",
    ask: "Devolver arquivos após a suspensão a", rule: "Sua regra", org: "Regra da organização", no: "Você recusou", refused: "Bloqueado pela regra", more: "a mais",
  },
  uk: {
    roomUpdate: "Онови застосунок, щоб отримати файли із сервера.",
    back: "Після сну файли повернуто на", both: "Збережено обидва файли (оригінал → копія) на", kept: "Файли залишилися на сервері й не повернулися на",
    update: "Файли чекають на сервері. Онови застосунок на", denied: "Файли чекають на сервері. Після наступного пробудження або тривалого відключення можна знову дозволити доступ до",
    ask: "Повернути файли після сну на", rule: "Твоє правило", org: "Правило організації", no: "Ти відмовився", refused: "Заблоковано правилом", more: "додатково",
  },
  zh: {
    roomUpdate: "请更新应用以取回服务器上的文件。",
    back: "唤醒后已恢复文件至", both: "已保留两个文件（原件 → 副本）", kept: "文件保留在服务器上，未恢复至",
    update: "文件正在服务器上等待。请更新以下设备上的应用", denied: "文件正在服务器上等待。下次唤醒或长时间断开后可再次授权",
    ask: "唤醒后是否将文件恢复至", rule: "你的规则", org: "组织规则", no: "你已拒绝", refused: "规则已阻止", more: "个其他文件",
  },
  "zh-tw": {
    roomUpdate: "請更新應用程式以取回伺服器上的檔案。",
    back: "喚醒後已還原檔案至", both: "已保留兩個檔案（原檔 → 副本）", kept: "檔案保留在伺服器上，未還原至",
    update: "檔案正在伺服器上等待。請更新下列裝置上的應用程式", denied: "檔案正在伺服器上等待。下次喚醒或長時間中斷連線後可再次授權",
    ask: "喚醒後是否將檔案還原至", rule: "你的規則", org: "組織規則", no: "你已拒絕", refused: "規則已封鎖", more: "個其他檔案",
  },
};

export function returnLabels(language: string): Labels | undefined {
  const tag = language.trim().toLowerCase().replaceAll("_", "-");
  const key = /^zh-(tw|hant|hk)\b/.test(tag) ? "zh-tw" : tag.split("-")[0]!;
  return Object.hasOwn(labels, key) ? labels[key] : undefined;
}
