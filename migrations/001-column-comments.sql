-- 仅添加表及字段备注，保持字段类型、默认值、字符集、索引和数据不变。
-- 已有 shiwu 数据库执行：mysql -h 127.0.0.1 -u root shiwu < server/migrations/001-column-comments.sql

ALTER TABLE `categories`
  MODIFY COLUMN id INT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '分类唯一编号，自增主键',
  MODIFY COLUMN name VARCHAR(40) NOT NULL COMMENT '分类名称，唯一，用于商品归属及小程序分类筛选',
  MODIFY COLUMN revision INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '分类版本号，用于编辑和删除时的乐观锁校验',
  COMMENT='商品分类表，维护分类名称及并发编辑版本';

ALTER TABLE `products`
  MODIFY COLUMN id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '商品唯一编号，主键',
  MODIFY COLUMN name VARCHAR(40) NOT NULL COMMENT '商品名称，用于列表、详情及搜索展示',
  MODIFY COLUMN subtitle VARCHAR(60) NOT NULL COMMENT '商品简短介绍，用于列表展示及搜索',
  MODIFY COLUMN category VARCHAR(40) NOT NULL COMMENT '商品所属分类名称，由应用层校验并在分类改名时事务同步',
  MODIFY COLUMN price INT UNSIGNED NOT NULL COMMENT '商品售价，单位为分，以整数存储',
  MODIFY COLUMN stock INT UNSIGNED NOT NULL COMMENT '可售库存数量，单位为件，下单扣减，取消订单回补',
  MODIFY COLUMN image VARCHAR(200) NOT NULL COMMENT '商品主图路径，本地素材为/assets/，上传图片为/uploads/',
  MODIFY COLUMN color VARCHAR(40) NOT NULL COMMENT '商品款式或颜色说明',
  MODIFY COLUMN material VARCHAR(60) NOT NULL COMMENT '商品材质说明',
  MODIFY COLUMN size VARCHAR(60) NOT NULL COMMENT '商品规格或容量说明',
  MODIFY COLUMN tag VARCHAR(20) NOT NULL COMMENT '商品展示标签，例如新品、人气好物',
  MODIFY COLUMN description TEXT NOT NULL COMMENT '商品详情介绍正文',
  MODIFY COLUMN notes JSON NOT NULL COMMENT '商品使用或保养说明，JSON字符串数组',
  MODIFY COLUMN active BOOLEAN NOT NULL DEFAULT TRUE COMMENT '商品上架状态，1为在售，0为下架',
  MODIFY COLUMN revision INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '商品版本号，用于防止旧表单覆盖商品或库存的最新修改',
  MODIFY COLUMN sort_order BIGINT NOT NULL COMMENT '商品列表排序值，按升序排列，新建商品使用负的毫秒时间戳',
  COMMENT='商品表，保存展示信息、售价、库存及上架状态';

ALTER TABLE `orders`
  MODIFY COLUMN id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '订单唯一编号，主键',
  MODIFY COLUMN product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '关联商品编号，由应用层事务校验products.id',
  MODIFY COLUMN product_name VARCHAR(40) NOT NULL COMMENT '下单时的商品名称快照，商品改名后保持不变',
  MODIFY COLUMN unit_price INT UNSIGNED NOT NULL COMMENT '下单时的商品单价快照，单位为分',
  MODIFY COLUMN quantity INT UNSIGNED NOT NULL COMMENT '购买商品数量，单位为件',
  MODIFY COLUMN total BIGINT UNSIGNED NOT NULL COMMENT '订单商品总金额，单位为分，由服务端按单价乘数量计算',
  MODIFY COLUMN status VARCHAR(20) NOT NULL COMMENT '演示订单状态：待处理、已确认、已发货、已取消',
  MODIFY COLUMN image VARCHAR(200) NOT NULL COMMENT '下单时的商品主图路径快照，用于历史订单展示',
  MODIFY COLUMN color VARCHAR(40) NOT NULL COMMENT '下单时的商品款式或颜色快照',
  MODIFY COLUMN recipient_name VARCHAR(30) NOT NULL COMMENT '收货人姓名',
  MODIFY COLUMN recipient_phone VARCHAR(11) NOT NULL COMMENT '收货人手机号码，11位',
  MODIFY COLUMN recipient_address VARCHAR(200) NOT NULL COMMENT '完整收货地址，包含省市区、街道及门牌号',
  MODIFY COLUMN remark VARCHAR(100) NOT NULL DEFAULT '' COMMENT '下单时填写的订单备注，未填写时为空字符串',
  MODIFY COLUMN tracking VARCHAR(50) NOT NULL DEFAULT '' COMMENT '模拟发货的物流单号，未发货时为空字符串',
  MODIFY COLUMN created_at BIGINT UNSIGNED NOT NULL COMMENT '订单创建时间，Unix时间戳，单位为毫秒',
  MODIFY COLUMN updated_at BIGINT UNSIGNED NULL COMMENT '最近一次订单状态变更时间，毫秒时间戳，尚未变更时为NULL',
  MODIFY COLUMN request_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '下单请求幂等编号，唯一索引防止重复创建订单及重复扣库存',
  MODIFY COLUMN fingerprint TEXT NOT NULL COMMENT '下单参数的JSON序列化快照，用于校验同一幂等编号的请求内容一致',
  COMMENT='演示订单表，保存下单快照、收货信息及处理状态';
