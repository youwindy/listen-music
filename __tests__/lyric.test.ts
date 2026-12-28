import {
  buildLyricRequest,
  clampLyricOffset,
  findActiveLyricIndex,
  hasLyricTranslation,
  mergeLyrics,
  parseLrc,
  resolveLyricSeekTime,
} from '../src/utils/lyric';

describe('parseLrc', () => {
  test('空文本与纯空白返回空数组', () => {
    expect(parseLrc('')).toEqual([]);
    expect(parseLrc('   \n\t\n')).toEqual([]);
  });

  test('解析基础时间标签并忽略元信息行', () => {
    const lrc = [
      '[ti:测试歌曲]',
      '[ar:测试歌手]',
      '[00:01.00]第一句',
      '[00:03.50]第二句',
    ].join('\n');
    expect(parseLrc(lrc)).toEqual([
      { time: 1, text: '第一句' },
      { time: 3.5, text: '第二句' },
    ]);
  });

  test('一行多个时间标签会展开为多条歌词', () => {
    expect(parseLrc('[00:01.00][00:05.25]副歌')).toEqual([
      { time: 1, text: '副歌' },
      { time: 5.25, text: '副歌' },
    ]);
  });

  test('小数位 1~3 位均按位数换算秒', () => {
    expect(parseLrc('[00:01.5]a\n[00:01.50]b\n[00:01.500]c')).toEqual([
      { time: 1.5, text: 'a' },
      { time: 1.5, text: 'b' },
      { time: 1.5, text: 'c' },
    ]);
  });

  test('整数秒、冒号分隔小数与多位分钟', () => {
    expect(
      parseLrc('[01:05]整数\n[00:02:50]冒号\n[1:02.00]一分钟\n[100:00]长音频'),
    ).toEqual([
      { time: 2.5, text: '冒号' },
      { time: 62, text: '一分钟' },
      { time: 65, text: '整数' },
      { time: 6000, text: '长音频' },
    ]);
  });

  test('清除行内方括号标签并跳过无时间或无文本的行', () => {
    const lrc = [
      '[by:某人]',
      '没有时间标签的文本',
      '[00:04.00]',
      '[00:02.00]带[00:03.00]标签 [ti:标题] 的歌词',
    ].join('\n');
    expect(parseLrc(lrc)).toEqual([
      { time: 2, text: '带标签  的歌词' },
      { time: 3, text: '带标签  的歌词' },
    ]);
  });

  test('结果按时间升序排列', () => {
    expect(parseLrc('[00:10.00]后\n[00:02.00]前\n[00:05.00]中')).toEqual([
      { time: 2, text: '前' },
      { time: 5, text: '中' },
      { time: 10, text: '后' },
    ]);
  });

  test('支持 CRLF 换行并保留正文符号', () => {
    expect(parseLrc('[00:01.00]Hello, world! (Live)\r\n[00:02.00]你好')).toEqual([
      { time: 1, text: 'Hello, world! (Live)' },
      { time: 2, text: '你好' },
    ]);
  });
});

describe('findActiveLyricIndex', () => {
  const lines = [
    { time: 1, text: 'a' },
    { time: 3, text: 'b' },
    { time: 5, text: 'c' },
  ];

  test('空歌词返回 -1', () => {
    expect(findActiveLyricIndex([], 10)).toBe(-1);
  });

  test('早于第一句返回 -1，命中第一句返回 0', () => {
    expect(findActiveLyricIndex(lines, 0)).toBe(-1);
    expect(findActiveLyricIndex(lines, 0.8)).toBe(-1);
    expect(findActiveLyricIndex(lines, 1)).toBe(0);
  });

  test('两句之间高亮上一句，最后一句之后保持最后一句', () => {
    expect(findActiveLyricIndex(lines, 2.8)).toBe(0);
    expect(findActiveLyricIndex(lines, 2.9)).toBe(1);
    expect(findActiveLyricIndex(lines, 3)).toBe(1);
    expect(findActiveLyricIndex(lines, 4.8)).toBe(1);
    expect(findActiveLyricIndex(lines, 999)).toBe(2);
  });

  test('提前 0.15 秒的容差窗口', () => {
    // 4.9 + 0.15 >= 5，提前切到下一句；4.8 仍高亮上一句
    expect(findActiveLyricIndex(lines, 4.9)).toBe(2);
    expect(findActiveLyricIndex(lines, 4.8)).toBe(1);
    // 3 秒处的第二句：2.9 + 0.15 >= 3 提前切到第二句，2.8 仍高亮第一句
    expect(findActiveLyricIndex(lines, 2.9)).toBe(1);
    expect(findActiveLyricIndex(lines, 2.8)).toBe(0);
    // 1 秒处的第一句：0.9 + 0.15 >= 1
    expect(findActiveLyricIndex(lines, 0.9)).toBe(0);
    expect(findActiveLyricIndex(lines, 0.84)).toBe(-1);
  });

  test('相同时间戳取最后一个匹配项', () => {
    const dup = [
      { time: 5, text: 'x' },
      { time: 5, text: 'y' },
    ];
    expect(findActiveLyricIndex(dup, 5)).toBe(1);
  });

  test('歌词偏移：正偏移让歌词延后出现，负偏移让歌词提前出现', () => {
    const offsetLines = [{ time: 5, text: 'a' }];
    // 正偏移 +0.5s：进度 5.0 时按 4.5 判定仍未到，进度 5.5 时按 5.0 命中
    expect(findActiveLyricIndex(offsetLines, 5 - 0.5)).toBe(-1);
    expect(findActiveLyricIndex(offsetLines, 5.5 - 0.5)).toBe(0);
    // 负偏移 -0.5s：进度 4.5 时按 5.0 判定提前命中
    expect(findActiveLyricIndex(offsetLines, 4.5 - -0.5)).toBe(0);
  });
});

describe('mergeLyrics', () => {
  const baseLines = parseLrc('[00:01.00]Hello\n[00:03.00]World\n[00:05.00]End');

  test('空翻译或无时间轴翻译时保持原歌词行不变', () => {
    expect(mergeLyrics(baseLines, '')).toBe(baseLines);
    expect(mergeLyrics(baseLines, '纯文本翻译')).toBe(baseLines);
    expect(mergeLyrics([], '[00:01.00]你好')).toEqual([]);
  });

  test('按时间戳最近匹配合并译文，容差边界 0.2s 内生效', () => {
    const translation = [
      '[00:01.05]你好',
      '[00:02.80]世界',
      '[00:05.21]结束',
    ].join('\n');
    expect(mergeLyrics(baseLines, translation)).toEqual([
      { time: 1, text: 'Hello', translation: '你好' },
      { time: 3, text: 'World', translation: '世界' },
      { time: 5, text: 'End' },
    ]);
  });

  test('多条候选译文时取时间最近的一条，超出容差的行不含 translation 字段', () => {
    const translation = [
      '[00:00.80]近',
      '[00:01.10]更近',
      '[00:03.50]超时',
    ].join('\n');
    const merged = mergeLyrics(baseLines, translation);
    expect(merged[0].translation).toBe('更近');
    expect(merged[1]).toEqual({ time: 3, text: 'World' });
    expect(merged[2]).toEqual({ time: 5, text: 'End' });
  });

  test('自定义容差生效', () => {
    const translation = '[00:01.30]较远';
    expect(mergeLyrics(baseLines, translation)[0].translation).toBeUndefined();
    expect(mergeLyrics(baseLines, translation, 0.5)[0].translation).toBe('较远');
  });
});

describe('hasLyricTranslation', () => {
  test('仅有时间轴歌词时返回 true，空值或纯文本返回 false', () => {
    expect(hasLyricTranslation('[00:01.00]你好')).toBe(true);
    expect(hasLyricTranslation('')).toBe(false);
    expect(hasLyricTranslation('纯文本翻译')).toBe(false);
    expect(hasLyricTranslation('[ti:标题]')).toBe(false);
  });
});

describe('clampLyricOffset', () => {
  test('限制在 -5s ~ +5s 并吸附到 0.5s 步进', () => {
    expect(clampLyricOffset(0)).toBe(0);
    expect(clampLyricOffset(0.5)).toBe(0.5);
    expect(clampLyricOffset(0.74)).toBe(0.5);
    expect(clampLyricOffset(0.76)).toBe(1);
    expect(clampLyricOffset(9)).toBe(5);
    expect(clampLyricOffset(-9)).toBe(-5);
    expect(clampLyricOffset(-0.1)).toBe(0);
    expect(clampLyricOffset(NaN)).toBe(0);
  });
});

describe('resolveLyricSeekTime', () => {
  test('无偏移时返回歌词行时间，正偏移延后跳转、负偏移提前跳转', () => {
    expect(resolveLyricSeekTime(12.5, 0, 180)).toBe(12.5);
    expect(resolveLyricSeekTime(12.5, 0.5, 180)).toBe(13);
    expect(resolveLyricSeekTime(12.5, 2, 180)).toBe(14.5);
    expect(resolveLyricSeekTime(12.5, -0.5, 180)).toBe(12);
    expect(resolveLyricSeekTime(12.5, -5, 180)).toBe(7.5);
  });

  test('结果限制在 [0, duration] 内', () => {
    expect(resolveLyricSeekTime(0, -1, 180)).toBe(0);
    expect(resolveLyricSeekTime(0.2, -0.5, 180)).toBe(0);
    expect(resolveLyricSeekTime(179.8, 0.5, 180)).toBe(180);
    expect(resolveLyricSeekTime(200, 0, 180)).toBe(180);
    expect(resolveLyricSeekTime(12, 0, 12)).toBe(12);
  });

  test('duration 未知或非正数时仅保证非负，不按 0 截断', () => {
    expect(resolveLyricSeekTime(12, 0.5, 0)).toBe(12.5);
    expect(resolveLyricSeekTime(12, 0.5, -10)).toBe(12.5);
    expect(resolveLyricSeekTime(12, 0.5, NaN)).toBe(12.5);
    expect(resolveLyricSeekTime(-2, 0.5, 0)).toBe(0);
  });

  test('非法行时间返回 0，非法偏移按 0 处理', () => {
    expect(resolveLyricSeekTime(NaN, 0, 180)).toBe(0);
    expect(resolveLyricSeekTime(Infinity, 0, 180)).toBe(0);
    expect(resolveLyricSeekTime(-Infinity, 0, 180)).toBe(0);
    expect(resolveLyricSeekTime(12, NaN, 180)).toBe(12);
    expect(resolveLyricSeekTime(12, Infinity, 180)).toBe(12);
    expect(resolveLyricSeekTime(12, -Infinity, 180)).toBe(12);
  });
});

describe('buildLyricRequest', () => {
  test('保留 metingServer / urlId 与歌名歌手，供 Meting QQ 歌单等场景正确路由', () => {
    expect(
      buildLyricRequest({
        source: 'meting',
        lyricId: '004EALe94Pdesa',
        urlId: '004EALe94Pdesa',
        metingServer: 'tencent',
        name: '雾雨一夜',
        artists: ['文咏曜'],
      }),
    ).toEqual({
      source: 'meting',
      lyricId: '004EALe94Pdesa',
      urlId: '004EALe94Pdesa',
      metingServer: 'tencent',
      name: '雾雨一夜',
      artists: ['文咏曜'],
    });
  });

  test('可选字段为空时不下发，避免用空值覆盖路由', () => {
    expect(
      buildLyricRequest({
        source: 'netease',
        lyricId: '186016',
        name: '',
        artists: [],
      }),
    ).toEqual({
      source: 'netease',
      lyricId: '186016',
    });
  });
});
