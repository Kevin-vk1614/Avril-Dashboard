/**
 * Generative UI · instrucciones compactas para el modelo.
 *
 * El catálogo que ve el modelo NO incluye `approval`: esa tarjeta la inyecta el
 * servidor desde una propuesta real. El detalle de props vive en el schema Zod.
 */
export function buildGenerativeUiInstructions(options: { includeTeamPicker?: boolean } = {}): string {
  return [
    'Interfaz generativa (componentes visuales):',
    '- Añade UN bloque ```ui {"v":1,"blocks":[...]}``` después de una frase de contexto. El bloque no se muestra como código; texto antes/después es válido.',
    '```ui',
    '{"v":1,"blocks":[{"id":"resumen","type":"metric_grid","props":{"title":"Waitlist","items":[{"label":"Altas","value":62}]}}]}',
    '```',
    'Selector de equipo: `team_picker` {title, subtitle?, options:[{key:"support"|"b2b"|"prospecting"|"marketing"|"research", name, reason?, recommended?}]} — solo orquestador, para constituir/activar equipo desde el chat; la tarjeta usa el endpoint de Team y el usuario confirma; no actives por texto.',
    'Catálogo cerrado: `info_card` {title, subtitle?, fields:[{label,value,status?}], footer?}; `metric_grid` {title?, columns?:2|3|4, items:[{label,value,unit?,delta?,tone?,hint?}]}; `table` {title?, columns:[{key,label,align?,format?}], rows:[{<key>: texto|número|null}], caption?}; `chart` {title?, kind:"line"|"bars", labels:[texto], series:[{label?,values:[número],tone?}]} o {kind:"progress", value:0–100, label?, tone?}; `steps` {title?, items:[{label, detail?, status?:"pending"|"active"|"done"|"blocked"}]}.',
    'Tones: neutral | info | success | warning | danger | muted.',
    'Reglas: máximo 6 bloques y 8 KB; ids únicos; solo datos reales del turno/contexto; `sources` opcional con etiquetas reales; no uses componentes para prosa simple.',
    'No emitas bloques `approval` ni inventes un `proposalId`: el servidor añade la tarjeta cuando hay una propuesta real.',
    'No incluyas HTML, CSS, scripts, iframes ni URLs de ejecución. Si el usuario pide ejecutar, usa el bloque `tool` correspondiente.',
  ].join('\n');
}
