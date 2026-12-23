<h1>Plant watering reminder</h1>

<p>ESP32 reads sensor -> sends signal onto Google Apps Script -> Script reads Google sheets -> enters new data and calculates next sleep time -> sends calculated time back to ESP32 -> ESP32 sleeps and restarts</p>

Components:
<ul>
  <li>ESP32</li>
  <li>Soil moisture sensor</li>
  <li>Battery</li>
</ul>

<img width="645" height="523" alt="image" src="https://github.com/user-attachments/assets/df8f4405-5d04-4791-8a03-42916fd6edd1" />
<table>
  <tr>
    <td>Sensor GND</td>
    <td>ESP32 GND</td>
  </tr>
  <tr>
    <td>Sensor VCC</td>
    <td>ESP32 3V3</td>
  </tr>
  <tr>
    <td>Sensor AOUT</td>
    <td>ESP32  34</td>
  </tr>
  <tr>
    <td>Battery VCC</td>
    <td>ESP32  5V</td>
  </tr>
  <tr>
    <td>Battery GND</td>
    <td>ESP32 GND</td>
  </tr>
</table>
