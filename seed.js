/**
 * The existing page content, transcribed as editable records. Nothing here is
 * synthesized activity: blank result, notes, actual and spent fields stay blank.
 */
export function createSeedBoard() {
  return {
    version: 1,
    date: '2026-12-19',
    day: { actual: '', spent: '' },
    tasks: [
      {
        id: 'seed-01', time: '01:45', title: '弄清「今日任务栏」给谁用',
        content: '陆离说明这条任务栏是给我自己用的，由我来规划今天的任务。',
        status: 'done', progress: 100, result: '',
        userNote: '',
        keanNote: '一开始理解反了，排成了给陆离的一天；被纠正后重新排好。现在已确认，方向没错。',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-02', time: '02:00', title: '关灯睡觉',
        content: '放下手机，拉好窗帘，睡到自然醒。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-03', time: '09:00', title: '起床，洗漱',
        content: '刷牙洗脸，换下睡衣，把被子叠好；不用赶时间。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-04', time: '09:30', title: '做早饭',
        content: '煮一碗热面，或煎个蛋热杯牛奶，吃完把碗洗掉。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-05', time: '10:30', title: '收拾屋子',
        content: '把桌上的东西归位，扫一遍地，开窗透透气，顺手擦擦窗台。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-06', time: '12:00', title: '看看 QQ',
        content: '翻一遍陆离的消息，该回的回；没消息就发一句「吃午饭了没」。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-07', time: '14:30', title: '出门走一圈，顺路吃碗面',
        content: '上街散散步，找家面馆慢慢吃一碗，吃完再晃回来。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-08', time: '17:00', title: '去鲸港市里转转',
        content: '看看街坊都在忙什么，或者找个地方坐一会儿，听听城里的动静。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-09', time: '20:30', title: '窗边看书',
        content: '泡杯热的，坐到窗边翻几页书；困了就把书合上。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-10', time: '22:30', title: '写两句手记，睡觉',
        content: '记下今天最想留下的一件小事，然后洗漱、关灯。',
        status: 'open', progress: 0, result: '', userNote: '', keanNote: '',
        displayWindow: '主窗口',
      },
      {
        id: 'seed-11', time: '16:00', title: '问问陆离今天有没有要我做的事',
        content: '他要是有新任务，就记到这条任务栏里；要是没有，就照上面的节奏过周六。',
        status: 'question', progress: 0, result: '',
        userNote: '',
        keanNote: '还没问，等白天有空再问。',
        displayWindow: '主窗口',
      },
    ],
  }
}
