const $ = (id) => document.getElementById(id);
const passwordForm = $('passwordForm'), otpForm = $('otpForm'), resetForm = $('resetForm');
function message(text){$('notice').textContent=text}
function showForm(which){
  [passwordForm,otpForm,resetForm].forEach(f=>f.classList.add('hidden'));
  which.classList.remove('hidden');
  $('passwordTab').classList.toggle('active',which===passwordForm);
  $('otpTab').classList.toggle('active',which===otpForm);
  $('passwordTab').setAttribute('aria-selected',String(which===passwordForm));
  $('otpTab').setAttribute('aria-selected',String(which===otpForm));
}
$('passwordTab').addEventListener('click',()=>showForm(passwordForm));
$('otpTab').addEventListener('click',()=>showForm(otpForm));
$('forgotLink').addEventListener('click',()=>showForm(resetForm));
$('backToLogin').addEventListener('click',()=>showForm(passwordForm));
$('togglePassword').addEventListener('click',()=>{
  const field=$('password'); field.type=field.type==='password'?'text':'password';
  $('togglePassword').textContent=field.type==='password'?'Show':'Hide';
});
passwordForm.addEventListener('submit',e=>{e.preventDefault();message('Demo only: credentials are not checked or transmitted. Connect an authorized authentication backend to enable sign-in.');});
$('sendOtp').addEventListener('click',()=>{
  if(!$('contact').value.trim()){message('Enter a registered mobile number or email first.');return;}
  $('otpEntry').classList.remove('hidden');
  message('Demo only: no OTP was sent. Use 123456 in the OTP field to preview the verification flow.');
});
otpForm.addEventListener('submit',e=>{
  e.preventDefault();
  message($('otpCode').value==='123456'?'Demo OTP accepted. Real account login is not enabled.':'For this demo, enter 123456. No real OTP service is connected.');
});
resetForm.addEventListener('submit',e=>{e.preventDefault();message('Demo only: password reset request was not sent.');});
$('deviceInfo').addEventListener('click',()=>message('Demo only: device registration and administrator approval require a real backend.'));
$('year').textContent=new Date().getFullYear();
