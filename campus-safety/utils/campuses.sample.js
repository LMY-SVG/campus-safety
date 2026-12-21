// 校区清单 —— 示例数据（公开示例，不含任何真实校区与人员信息）
//
// 使用方式：
//   把本文件复制为同目录下的 campuses.js，再填入你自己的校区数据。
//   campuses.js 已被 .gitignore 排除，真实数据不会被提交。
//
// 字段说明：
//   id          校区唯一标识（与云库 campuses.id 对应）
//   seq         序号，用于列表排序
//   region      大区，例如 "成都一区"
//   area        区域，例如 "成华区域校"
//   name        校区名称
//   fiscal_year 开校财年，例如 "2014暑" / "2019寒"
//   leader      校区负责人
//   grp         巡查负责组，例如 "门店空间组"
module.exports = [
  {id:"C001",seq:1,region:"示例大区",area:"示例区域A",name:"示例第一中心校",fiscal_year:"2014暑",leader:"张三",grp:"巡查一组"},
  {id:"C002",seq:2,region:"示例大区",area:"示例区域A",name:"示例第二中心校",fiscal_year:"2019寒",leader:"李四",grp:"巡查一组"},
  {id:"C003",seq:3,region:"示例大区",area:"示例区域B",name:"示例第三中心校",fiscal_year:"2021暑",leader:"王五",grp:"巡查二组"},
  {id:"C004",seq:4,region:"示例二区",area:"示例区域C",name:"示例第四中心校",fiscal_year:"2023春",leader:"赵六",grp:"巡查二组"}
];
