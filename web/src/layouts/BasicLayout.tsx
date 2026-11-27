import { useMemo, useState } from 'react';
import {
  Button,
  Drawer,
  Layout,
  Menu,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  AppstoreOutlined,
  CloudUploadOutlined,
  FileTextOutlined,
  LogoutOutlined,
  MenuOutlined,
  UserOutlined,
  WechatOutlined,
} from '@ant-design/icons';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { clearAuth, getUser } from '../api/client';
import { useIsMobile } from '../hooks/useIsMobile';
import WxBindModal from '../components/WxBindModal';

const { Header, Sider, Content } = Layout;

/** 路径 → 页面标题 */
function titleOf(pathname: string): string {
  if (pathname.startsWith('/doc/edit')) return '编辑单据';
  if (pathname.startsWith('/doc/view')) return '单据详情';
  if (pathname.startsWith('/doc')) return '业务单据';
  if (pathname.startsWith('/md/items')) return '物料档案';
  if (pathname.startsWith('/import')) return '管家婆导入';
  return '仓库 ERP';
}

/** 路径 → 侧边栏高亮项 */
function menuKeyOf(pathname: string): string {
  if (pathname.startsWith('/doc')) return '/doc';
  if (pathname.startsWith('/md/items')) return '/md/items';
  if (pathname.startsWith('/import')) return '/import';
  return '/doc';
}

// 即时库存页已按需求移除；后端 /api/stock/balance 仍保留，需要时再做报表
const MENU_ITEMS = [
  { key: '/doc', icon: <FileTextOutlined />, label: '业务单据' },
  { key: '/md/items', icon: <AppstoreOutlined />, label: '物料档案' },
  { key: '/import', icon: <CloudUploadOutlined />, label: '管家婆导入' },
];

export default function BasicLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [wxOpen, setWxOpen] = useState(false);
  const user = getUser<{ username: string; realName?: string }>();

  const items = useMemo(() => MENU_ITEMS, []);

  const onLogout = () => {
    clearAuth();
    navigate('/login', { replace: true });
  };

  const onMenuClick = ({ key }: { key: string }) => {
    navigate(key);
    setDrawerOpen(false);
  };

  const menu = (
    <Menu
      theme="dark"
      mode="inline"
      selectedKeys={[menuKeyOf(location.pathname)]}
      items={items}
      onClick={onMenuClick}
    />
  );

  return (
    <Layout className="min-h-screen">
      {isMobile ? (
        <Drawer
          placement="left"
          width={220}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          closable={false}
          styles={{ body: { padding: 0, background: '#001529' }, header: { display: 'none' } }}
        >
          <div className="flex h-14 items-center justify-center font-semibold tracking-wide text-white">
            仓库 ERP
          </div>
          {menu}
        </Drawer>
      ) : (
        <Sider theme="dark" width={200}>
          <div className="flex h-14 items-center justify-center font-semibold tracking-wide text-white">
            仓库 ERP
          </div>
          {menu}
        </Sider>
      )}

      <Layout>
        <Header className="flex items-center justify-end bg-white px-6 max-md:h-12 max-md:px-2 max-md:leading-[48px]">
          <Space size={8}>
            {isMobile && (
              <Button
                type="text"
                aria-label="打开菜单"
                icon={<MenuOutlined />}
                onClick={() => setDrawerOpen(true)}
              />
            )}
            <Tag icon={<UserOutlined />}>{user?.realName || user?.username || '未登录'}</Tag>
            <Button
              type="text"
              icon={<WechatOutlined className="text-[#07c160]" />}
              onClick={() => setWxOpen(true)}
            >
              {isMobile ? '' : '绑定微信'}
            </Button>
            <Button type="text" icon={<LogoutOutlined />} onClick={onLogout}>
              {isMobile ? '' : '退出'}
            </Button>
          </Space>
        </Header>
        <Content className="p-6 max-md:p-3 max-md:[&_.ant-card-body]:p-3 max-md:[&_.ant-table-cell_.ant-btn-sm]:h-[30px] max-md:[&_.ant-table-cell_.ant-btn-sm]:px-1.5">
          <Typography.Title level={isMobile ? 5 : 4} className="!mt-0">
            {titleOf(location.pathname)}
          </Typography.Title>
          <Outlet />
        </Content>
      </Layout>

      <WxBindModal open={wxOpen} onClose={() => setWxOpen(false)} />
    </Layout>
  );
}
