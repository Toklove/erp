import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Button, message, Space, Spin } from 'antd';
import { PrinterOutlined, CloseOutlined, DownloadOutlined } from '@ant-design/icons';
import { useParams } from 'react-router-dom';
import { docApi, type DocLine } from '../api/doc';
import { COMPANY } from '../config/company';
import { fmtMoney, toChineseAmount } from '../utils/cn-money';
import { exportElementToPng, pngFileName } from '../utils/export-png';
import qrcode from "../assets/qr.png";
import qrcode2 from "../assets/qr2.png";

/** 明细至少补齐到这么多行，针式纸上是常见做法 */
const MIN_ROWS = 8;

/**
 * 纸张宽度（mm），必须与下方 sheet 的 w-[225mm] 保持一致。
 * 1in = 25.4mm = 96px，这个换算跟设备无关，所以能直接算出纸张的 CSS 像素宽度。
 */
const SHEET_WIDTH_MM = 225;
const SHEET_WIDTH_PX = (SHEET_WIDTH_MM / 25.4) * 96;

const previewClass =
  'relative w-full print:!static print:!h-auto print:!w-auto print:!overflow-visible';
const sheetClass =
  "mx-auto box-border flex min-h-[130mm] w-[225mm] flex-col justify-between bg-white px-[8mm] py-[6mm] text-[12px] leading-[1.5] text-black shadow-[0_2px_12px_rgba(0,0,0,0.12)] [font-family:SimSun,'宋体','Songti_SC',serif] print:m-0 print:min-h-0 print:w-auto print:p-0 print:shadow-none print:!static print:!transform-none";
const metaRowClass = 'flex items-baseline overflow-hidden text-ellipsis whitespace-nowrap leading-[1.7]';
const metaLabelClass = 'shrink-0 text-black';
const metaValueClass = 'min-w-0 flex-1 overflow-hidden text-ellipsis border-b border-dotted border-[#666] pl-0.5';
const tableClass =
  'mt-0.5 w-full table-fixed border-collapse [&_td]:break-all [&_td]:border [&_td]:border-black [&_td]:px-[3px] [&_td]:py-0.5 [&_td]:text-xs [&_td]:leading-[1.45] [&_th]:break-all [&_th]:border [&_th]:border-black [&_th]:bg-white [&_th]:px-[3px] [&_th]:py-0.5 [&_th]:text-center [&_th]:text-xs [&_th]:font-bold [&_th]:leading-[1.45]';
const footLineClass = 'flex justify-between gap-3 leading-[1.8]';
const signItemClass = 'flex-1 whitespace-nowrap';

/** 屏幕预览；打印时用 ! 盖掉手机端的内边距和 JS 写上的缩放 */
const shellCls =
  'min-h-screen bg-[#f0f2f5] py-6 max-md:overflow-x-auto max-md:px-2 max-md:py-3 print:!min-h-0 print:!overflow-visible print:!bg-white print:!p-0';
const toolbarCls =
  'mx-auto mb-4 box-border flex w-[225mm] max-w-full justify-end gap-2 max-md:w-auto max-md:px-2 print:!hidden';

export default function DocPrintPage() {
  const { id } = useParams();
  const [doc, setDoc] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);
  const [printed, setPrinted] = useState(false);
  /** 正在把单据渲染成 PNG（生成期间按钮转圈、防重复点击） */
  const [exporting, setExporting] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  /** 预览缩放倍率：1 表示按纸张原始大小预览 */
  const [previewScale, setPreviewScale] = useState(1);
  /** 缩放后容器需要补的高度（transform 不改变布局尺寸） */
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      setDoc(await docApi.detail(Number(id)));
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (doc) document.title = `${doc.docNo || ''} ${doc.docTypeName || ''}`;
  }, [doc]);

  /**
   * 手机 / 窄窗口预览：纸张是固定的 225mm，屏幕放不下时整体等比缩小，
   * 保证单据完整落在屏幕内，不会横向跑到屏幕外。
   *
   * 这里用 transform: scale() 而不是 zoom：zoom 是 2024 年才「新可用」的属性，
   * 仓库配的手持终端、旧版 iOS/Android WebView 上会失效，失效就直接横向溢出。
   * transform 只影响绘制、不影响布局（这是浏览器里最稳的做法），
   * 所以缩放后必须自己把容器高度补回来，否则下方会留一大块空白、也滚不动。
   */
  useLayoutEffect(() => {
    if (!doc) return;
    const shell = shellRef.current;
    if (!shell) return;

    const measure = () => {
      const cs = getComputedStyle(shell);
      const padding = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const available = shell.clientWidth - padding;
      if (available <= 0) return;

      // 只缩不放；向下取整到三位小数，避免四舍五入后反而挤出 1px
      const raw = Math.min(1, available / SHEET_WIDTH_PX);
      const next = Math.floor(raw * 1000) / 1000;
      setPreviewScale(next);
      const sheetHeight = sheetRef.current?.offsetHeight || 0;
      setPreviewHeight(next < 1 ? Math.ceil(sheetHeight * next) + 1 : null);
    };

    measure();
    // 旋转屏幕、改窗口大小、明细行数变化都要重新量
    const ro = new ResizeObserver(measure);
    ro.observe(shell);
    if (sheetRef.current) ro.observe(sheetRef.current);
    return () => ro.disconnect();
  }, [doc]);

  const lines: DocLine[] = doc?.lines || [];

  const rows = useMemo(() => {
    const filled = [...lines];
    while (filled.length < MIN_ROWS) filled.push({ lineNo: filled.length + 1 } as DocLine);
    return filled;
  }, [lines]);

  const pageTotal = lines.reduce((s, l) => s + Number(l.amount || 0), 0);
  const paid = Number(doc?.paidAmount || 0);
  const owe = pageTotal - paid;

  const doPrint = async () => {
    if (!id) return;
    try {
      await docApi.printed(Number(id));
      setPrinted(true);
    } catch {
      /* 打印计数失败不阻断打印 */
    }
    window.setTimeout(() => window.print(), 120);
  };

  /** 把整张单据（含二维码、签字栏）渲染成 PNG 下载 */
  const doDownloadPng = async () => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    setExporting(true);
    try {
      const name = pngFileName(doc?.docTypeName || '单据', doc?.docNo);
      const result = await exportElementToPng(sheet, name);
      message.success(`已保存 ${result.fileName}（${result.width}×${result.height}）`);
    } catch (e) {
      message.error(`导出 PNG 失败：${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className={`${shellCls} flex justify-center pt-[120px]`}>
        <Spin size="large" />
      </div>
    );
  }

  if (!doc) {
    return <div className={shellCls}>单据不存在</div>;
  }

  const scaled = previewScale < 1 && previewHeight != null;
  const sheetStyle: CSSProperties | undefined = scaled
    ? {
        position: 'absolute',
        top: 0,
        left: 0,
        // 绝对定位时两个 auto margin 的行为不直观，这里明确归零，让纸张左边缘对齐容器
        margin: 0,
        transform: `scale(${previewScale})`,
        transformOrigin: 'top left',
      }
    : undefined;

  return (
    <div className={shellCls} ref={shellRef}>
      <div className={toolbarCls}>
        <Space wrap>
          {printed && <span className="text-xs text-[#999]">已计入打印次数</span>}
          <Button icon={<CloseOutlined />} onClick={() => window.close()}>
            关闭
          </Button>
          <Button icon={<DownloadOutlined />} loading={exporting} onClick={doDownloadPng}>
            下载 PNG
          </Button>
          <Button type="primary" icon={<PrinterOutlined />} onClick={doPrint}>
            打印
          </Button>
        </Space>
      </div>

      {/* 缩放容器：屏幕够宽时纸张保持 225mm 并居中；放不下时由 JS 缩放并补足高度 */}
      <div
        className={`${previewClass}${scaled ? ' overflow-hidden' : ''}`}
        style={scaled ? { height: previewHeight } : undefined}
      >
        <div className={sheetClass} ref={sheetRef} style={sheetStyle}>
<div>
          <div className="pb-1 text-center text-[21px] font-bold tracking-[3px]">
          {COMPANY.name}
          {doc.docTypeName || '销售单'}
        </div>
        <div className="mb-1.5 h-[2px] border-t-2 border-b border-black" />

        <div className="mb-1 flex justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className={metaRowClass}>
              <span className={metaLabelClass}>发货仓库：</span>
              <span className={metaValueClass}>{doc.warehouseName || ''}</span>
            </div>
            <div className={metaRowClass}>
              <span className={metaLabelClass}>客户名称：</span>
              <span className={metaValueClass}>{doc.partnerName || ''}</span>
            </div>
            <div className={metaRowClass}>
              <span className={metaLabelClass}>联系地址：</span>
              <span className={metaValueClass}>{doc.contactAddress || ''}</span>
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className={metaRowClass}>
              <span className={metaLabelClass}>录单日期：</span>
              <span className={metaValueClass}>{doc.bizDate || ''}</span>
            </div>
            <div className={metaRowClass}>
              <span className={metaLabelClass}>单据编号：</span>
              <span className={metaValueClass}>{doc.docNo || ''}</span>
            </div>
            <div className={metaRowClass}>
              <span className={metaLabelClass}>联系电话：</span>
              <span className={metaValueClass}>{doc.contactPhone || ''}</span>
            </div>
            <div className={metaRowClass}>
              <span className={metaLabelClass}>摘　　要：</span>
              <span className={metaValueClass}>{doc.summary || ''}</span>
            </div>
          </div>
        </div>

        <table className={tableClass}>
          <colgroup>
            <col className="w-[7%]" />
            <col className="w-[25%]" />
            <col className="w-[13%]" />
            <col className="w-[9%]" />
            <col className="w-[7%]" />
            <col className="w-[9%]" />
            <col className="w-[10%]" />
            <col className="w-[11%]" />
            <col className="w-[9%]" />
          </colgroup>
          <thead>
            <tr>
              <th>行号</th>
              <th>存货名称</th>
              <th>规格</th>
              <th>颜色</th>
              <th>单位</th>
              <th>数量</th>
              <th>单价</th>
              <th>金额</th>
              <th>备注</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l, i) => (
              <tr key={i}>
                <td className="text-center">{l.itemName ? i + 1 : ''}</td>
                <td>{l.itemName || ''}</td>
                <td>{l.itemSpec || ''}</td>
                <td>{l.itemColor || ''}</td>
                <td className="text-center">{l.unitName || ''}</td>
                <td className="text-right tabular-nums">{l.itemName ? Number(l.qty || 0).toFixed(2) : ''}</td>
                <td className="text-right tabular-nums">{l.itemName ? fmtMoney(l.price) : ''}</td>
                <td className="text-right tabular-nums">{l.itemName ? fmtMoney(l.amount) : ''}</td>
                <td>{l.remark || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
</div>

        <div className="">
          <div>
          <div className={footLineClass}>
            <div>
            <img src={qrcode} alt="Logo" className="inline-block h-[100px] w-[100px] max-w-none" />
            {/* <img src={qrcode2} alt="Logo" className="inline-block h-[100px] w-[100px] max-w-none" /> */}
            </div>
           <div>
             <span>
              合计：<b>{toChineseAmount(pageTotal)}</b>
            </span>
            <br></br>
            <span>
              页小计：<b>{fmtMoney(pageTotal)}</b>
            </span>
            <br></br>
               <span>
              欠款金额：<b>{fmtMoney(owe)}</b>
            </span>
            <br></br>
            <span>备注：{doc.remark || ''}</span>
           </div>
          </div>
    
          <div className={`${footLineClass} mt-1`}>
            <span>收款账户：{COMPANY.bankAccount || '＿＿＿＿＿＿＿＿＿＿＿＿'}</span>
            <span>地址：{COMPANY.address}</span>
          </div>
          <div className="mt-2.5 flex justify-between gap-3 leading-[2]">
            <span className={signItemClass}>制单人：{doc.creatorName || ''}</span>
            <span className={signItemClass}>经手人：{doc.handler || ''}</span>
            <span className={signItemClass}>客户签字：＿＿＿＿＿＿＿＿</span>
          </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
