-- 金额统一以分存储；表使用 InnoDB 支持事务及行锁。
CREATE TABLE IF NOT EXISTS categories (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '分类唯一编号，自增主键',
  name VARCHAR(40) NOT NULL COMMENT '分类名称，唯一，用于商品归属及小程序分类筛选',
  show_on_home BOOLEAN NOT NULL DEFAULT TRUE COMMENT '是否在小程序首页展示分类导航，1显示，0隐藏',
  home_sort INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '首页分类排序，数值越小越靠前，相同时按分类编号排列',
  revision INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '分类版本号，用于编辑和删除时的乐观锁校验',
  UNIQUE KEY uq_categories_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='商品分类表，维护分类名称及并发编辑版本';

CREATE TABLE IF NOT EXISTS products (
  id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY COMMENT '商品唯一编号，主键',
  name VARCHAR(40) NOT NULL COMMENT '商品名称，用于列表、详情及搜索展示',
  subtitle VARCHAR(60) NOT NULL COMMENT '商品简短介绍，用于列表展示及搜索',
  category VARCHAR(40) NOT NULL COMMENT '商品所属分类名称，由应用层校验并在分类改名时事务同步',
  price INT UNSIGNED NOT NULL COMMENT '商品售价，单位为分，以整数存储',
  stock INT UNSIGNED NOT NULL COMMENT '可售库存数量，单位为件，下单扣减，取消订单回补',
  image VARCHAR(200) NOT NULL COMMENT '商品主图路径，本地素材为/assets/，上传图片为/uploads/',
  shipping_label VARCHAR(8) NOT NULL DEFAULT '' COMMENT '商品配送展示说明：空字符串不显示，包邮或不包邮；不参与运费计算',
  color VARCHAR(40) NOT NULL COMMENT '商品款式或颜色说明',
  material VARCHAR(60) NOT NULL COMMENT '商品材质说明',
  size VARCHAR(60) NOT NULL COMMENT '商品规格或容量说明',
  tag VARCHAR(20) NOT NULL COMMENT '商品展示标签，例如新品、人气好物',
  description TEXT NOT NULL COMMENT '商品详情内容，兼容纯文本及经服务端过滤的富文本HTML',
  notes JSON NOT NULL COMMENT '商品使用或保养说明，JSON字符串数组',
  active BOOLEAN NOT NULL DEFAULT TRUE COMMENT '商品上架状态，1为在售，0为下架',
  is_carousel BOOLEAN NOT NULL DEFAULT FALSE COMMENT '首页轮播标记，最多10个商品，1为已标记；下架时保留标记但首页不展示',
  revision INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '商品版本号，用于防止旧表单覆盖商品或库存的最新修改',
  sort_order BIGINT NOT NULL COMMENT '商品列表排序值，按升序排列，新建商品使用负的毫秒时间戳',
  INDEX idx_products_active_sort (active, sort_order),
  INDEX idx_products_category (category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='商品表，保存展示信息、售价、库存及上架状态';

CREATE TABLE IF NOT EXISTS mini_users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '小程序用户唯一编号',
  openid VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '微信登录服务验证返回的用户OpenID，同一小程序内唯一',
  nickname VARCHAR(40) NOT NULL DEFAULT '' COMMENT '用户主动填写并确认的小程序昵称，未设置时为空',
  avatar VARCHAR(200) NOT NULL DEFAULT '' COMMENT '用户主动选择并保存的头像路径，未设置时为空',
  first_login_at BIGINT UNSIGNED NOT NULL COMMENT '首次微信登录时间，毫秒时间戳',
  last_login_at BIGINT UNSIGNED NOT NULL COMMENT '最近一次微信登录时间，毫秒时间戳',
  login_count INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '成功交换微信登录凭证的次数',
  UNIQUE KEY uq_mini_users_openid (openid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='真实微信登录的小程序用户，与后台管理员账户分开';

CREATE TABLE IF NOT EXISTS mini_sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY COMMENT '客户端登录令牌的SHA256哈希，不保存原始令牌',
  user_id INT UNSIGNED NOT NULL COMMENT '关联小程序用户编号',
  created_at BIGINT UNSIGNED NOT NULL COMMENT '登录会话创建时间，毫秒时间戳',
  expires_at BIGINT UNSIGNED NOT NULL COMMENT '登录会话失效时间，毫秒时间戳',
  INDEX idx_mini_sessions_expires (expires_at),
  INDEX idx_mini_sessions_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='小程序登录会话，只保存服务端生成令牌的哈希';

CREATE TABLE IF NOT EXISTS orders (
  id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY COMMENT '订单唯一编号，主键',
  user_id INT UNSIGNED NULL COMMENT '已验证的下单用户编号，历史或测试订单为NULL',
  buyer_openid VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '' COMMENT '下单时微信OpenID快照，历史或测试订单为空',
  product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '关联商品编号，由应用层事务校验products.id',
  product_name VARCHAR(40) NOT NULL COMMENT '下单时的商品名称快照，商品改名后保持不变',
  unit_price INT UNSIGNED NOT NULL COMMENT '下单时的商品单价快照，单位为分',
  quantity INT UNSIGNED NOT NULL COMMENT '购买商品数量，单位为件',
  total BIGINT UNSIGNED NOT NULL COMMENT '订单商品总金额，单位为分，由服务端按单价乘数量计算',
  status VARCHAR(20) NOT NULL COMMENT '演示订单状态：待处理、已确认、已发货、已取消',
  image VARCHAR(200) NOT NULL COMMENT '下单时的商品主图路径快照，用于历史订单展示',
  color VARCHAR(40) NOT NULL COMMENT '下单时的商品款式或颜色快照',
  recipient_name VARCHAR(30) NOT NULL COMMENT '收货人姓名',
  recipient_phone VARCHAR(11) NOT NULL COMMENT '收货人手机号码，11位',
  recipient_address VARCHAR(200) NOT NULL COMMENT '完整收货地址，包含省市区、街道及门牌号',
  remark VARCHAR(100) NOT NULL DEFAULT '' COMMENT '下单时填写的订单备注，未填写时为空字符串',
  tracking VARCHAR(50) NOT NULL DEFAULT '' COMMENT '模拟发货的物流单号，未发货时为空字符串',
  created_at BIGINT UNSIGNED NOT NULL COMMENT '订单创建时间，Unix时间戳，单位为毫秒',
  updated_at BIGINT UNSIGNED NULL COMMENT '最近一次订单状态变更时间，毫秒时间戳，尚未变更时为NULL',
  request_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '下单请求幂等编号，唯一索引防止重复创建订单及重复扣库存',
  fingerprint TEXT NOT NULL COMMENT '下单参数的JSON序列化快照，用于校验同一幂等编号的请求内容一致',
  UNIQUE KEY uq_orders_request_key (request_key),
  INDEX idx_orders_status_created (status, created_at),
  INDEX idx_orders_created (created_at),
  INDEX idx_orders_user_created (user_id,created_at),
  INDEX idx_orders_product (product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='演示订单表，保存下单快照、收货信息及处理状态';

CREATE TABLE IF NOT EXISTS mini_addresses (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '收货地址唯一编号',
  user_id INT UNSIGNED NOT NULL COMMENT '地址所属小程序用户编号，由应用层校验，不使用外键',
  recipient_name VARCHAR(30) NOT NULL COMMENT '收货人姓名',
  recipient_phone VARCHAR(11) NOT NULL COMMENT '收货人中国大陆手机号',
  recipient_address VARCHAR(200) NOT NULL COMMENT '完整收货地址，包含省市区、街道及门牌号',
  is_default BOOLEAN NOT NULL DEFAULT FALSE COMMENT '是否为该用户默认地址，由用户行锁保证最多一个',
  revision INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '地址版本号，防止旧页面覆盖最新修改',
  created_at BIGINT UNSIGNED NOT NULL COMMENT '地址创建时间，毫秒时间戳',
  updated_at BIGINT UNSIGNED NOT NULL COMMENT '地址最近修改时间，毫秒时间戳',
  INDEX idx_mini_addresses_user (user_id,is_default,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='小程序用户收货地址簿，每用户最多20条，订单另存地址快照';

CREATE TABLE IF NOT EXISTS mini_favorites (
  user_id INT UNSIGNED NOT NULL COMMENT '收藏所属小程序用户编号，由应用层校验',
  product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '收藏商品编号，由应用层事务校验并在商品删除时清理',
  created_at BIGINT UNSIGNED NOT NULL COMMENT '首次收藏时间，毫秒时间戳',
  PRIMARY KEY (user_id,product_id),
  INDEX idx_mini_favorites_product (product_id),
  INDEX idx_mini_favorites_created (user_id,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='按用户保存的商品收藏，不使用外键';

CREATE TABLE IF NOT EXISTS admin_accounts (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '后台账户唯一编号',
  username VARCHAR(30) NOT NULL COMMENT '后台登录账号，唯一且创建后不可修改',
  password_hash VARCHAR(128) CHARACTER SET ascii NOT NULL COMMENT 'scrypt密码派生哈希，不保存明文密码',
  password_salt VARCHAR(32) CHARACTER SET ascii NOT NULL COMMENT '每个密码独立的随机盐值',
  permissions JSON NOT NULL COMMENT '允许的操作权限标识数组，超级管理员具有全部权限',
  active BOOLEAN NOT NULL DEFAULT TRUE COMMENT '账户启用状态，1启用，0停用',
  is_super BOOLEAN NOT NULL DEFAULT FALSE COMMENT '内置超级管理员标记，仅admin为1，不允许变更',
  auth_version INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '认证及编辑版本，密码权限状态变更后递增使旧会话失效',
  created_at BIGINT UNSIGNED NOT NULL COMMENT '账户创建时间，毫秒时间戳',
  updated_at BIGINT UNSIGNED NOT NULL COMMENT '账户最后修改时间，毫秒时间戳',
  UNIQUE KEY uq_admin_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='后台账户及操作权限';
