(() => {
  'use strict';
  const by = id => document.getElementById(id);
  const vi = new URLSearchParams(location.search).get('lang') === 'vi';
  const tr = (en, vn) => vi ? vn : en;
  if (vi) {
    document.documentElement.lang = 'vi';
    document.title = 'Đóng góp · The $1 Global Experiment';
    document.querySelectorAll('[data-vi]').forEach(el => el.textContent = el.dataset.vi);
    Object.assign(by('language'),{lang:'en',href:'/support',textContent:'English'});
    for (const id of ['home','back','progress','privacy','kitchen','retry']) {
      const url = new URL(by(id).href);
      url.searchParams.set('lang','vi');
      by(id).href = url.href;
    }
  }
  if (['#love-kitchen','#project'].includes(location.hash)) by('language').href += location.hash;
  const labels = {
    recipient:['Recipient','Đơn vị tiếp nhận'],host:['Official domain','Tên miền chính thức'],
    purpose:['Use of funds','Mục đích'],budget:['Budget','Dự toán'],currency:['Currency','Loại tiền'],
    minimum:['Minimum','Mức tối thiểu'],fees:['Fees','Phí'],surplus:['Surplus','Tiền dư'],
    refunds:['Refunds','Hoàn tiền'],reporting:['Reporting','Báo cáo'],contact:['Contact','Liên hệ']
  };
  function status(en, vn, enBody, vnBody) {
    by('headline').textContent = tr(en,vn);
    by('details').textContent = tr(enBody,vnBody);
  }
  let generation = 0;
  async function refresh() {
    const id = ++generation;
    for (const el of ['direct','continue','pending','retry']) by(el).hidden = true;
    by('continue').removeAttribute('href');
    by('terms').replaceChildren();
    try {
      const response = await fetch('/api/support',{cache:'no-store',credentials:'omit',
        referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(9000)});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (id !== generation) return;
      if (data.mode === 'closed') {
        status('Giving for the 100 meals is closed','Chưa nhận tiền cho 100 suất',
          'We’re waiting for a dedicated campaign link. Please don’t send money to a personal account for THE $1.',
          'Chúng mình đang chờ đơn vị tiếp nhận xác nhận đường dẫn riêng. Vui lòng không chuyển tiền vào tài khoản cá nhân cho THE $1.');
        by('pending').hidden = false;
        return;
      }
      if (location.origin !== 'https://the-1-dollar-global-experiment.pages.dev' ||
          data.mode !== 'direct' || typeof data.revision !== 'string' || !/^[a-zA-Z0-9_-]{8,64}$/.test(data.revision)) throw Error();
      const copy = vi ? data.vi : data.en;
      for (const [key,label] of Object.entries(labels)) {
        const value = ['recipient','currency','host'].includes(key) ? data[key] : copy[key];
        if (typeof value !== 'string' || !value.trim()) throw Error();
        const row = document.createElement('div');
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = tr(...label);
        dd.textContent = value;
        row.append(dt,dd);
        by('terms').append(row);
      }
      status('Give directly','Đóng góp trực tiếp',
        'The recipient processes your gift and issues the receipt. This website never handles your money.',
        'Đơn vị tiếp nhận xử lý khoản đóng góp và cấp biên nhận. Tiền không đi qua website này.');
      const next = by('continue');
      next.textContent = tr('Continue to ','Đến trang ')+data.host+' ↗';
      next.href = '/api/support?go='+data.revision+(vi?'&lang=vi':'');
      next.hidden = by('direct').hidden = false;
    } catch {
      if (id !== generation) return;
      status('Unable to check THE $1’s status','Chưa kiểm tra được trạng thái của THE $1',
        'Please don’t send money for the 100 meals. Try checking again later.',
        'Vui lòng chưa chuyển tiền cho 100 suất cơm. Bạn có thể kiểm tra lại sau.');
      by('retry').hidden = false;
    }
  }
  refresh();
  window.addEventListener('pageshow',e => { if (e.persisted) refresh(); });
})();
