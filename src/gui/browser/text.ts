export function browser_text(language: string) {
    return language.toLowerCase().startsWith("ja") ? {
        workspace:"ワークスペース",new_window:"新しいブラウザーウィンドウ",title:"JAZU ブラウザー",back:"戻る",forward:"進む",reload:"再読み込み",address:"アドレス",placeholder:"ウェブサイトのアドレスを入力",go:"移動",deny:"許可しない",allow:"許可",media:"カメラまたはマイク",notifications:"通知",clipboard:"クリップボード",permission:(origin:string,label:string)=>`${origin} に${label}の使用を許可しますか？`,invalid:"HTTP または HTTPS のアドレスを入力してください",failed:"ページを読み込めませんでした"
    } : {
        workspace:"Workspace",new_window:"New Browser Window",title:"JAZU Browser",back:"Back",forward:"Forward",reload:"Reload",address:"Address",placeholder:"Enter a website address",go:"Go",deny:"Deny",allow:"Allow",media:"the camera or microphone",notifications:"notifications",clipboard:"the clipboard",permission:(origin:string,label:string)=>`Allow ${origin} to use ${label}?`,invalid:"Enter an HTTP or HTTPS address",failed:"This page could not be loaded"
    }
}
