import { findActiveLyricIndex, parseLrc } from '../src/utils/lyric';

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
});
