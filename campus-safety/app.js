const { wechatLogin } = require('./utils/api');

App({
  globalData: {
    appName: '校区安全巡查',
    loginState: 'idle',
    loginError: '',
  },

  onLaunch() {
    this.login();
  },

  login() {
    if (this.globalData.loginState === 'ok') return Promise.resolve(true);
    this.globalData.loginState = 'loading';
    return wechatLogin()
      .then(() => {
        this.globalData.loginState = 'ok';
        this.globalData.loginError = '';
        return true;
      })
      .catch((err) => {
        this.globalData.loginState = 'fail';
        this.globalData.loginError = (err && (err.message || err.errMsg)) || '登录失败';
        return false;
      });
  },
});
